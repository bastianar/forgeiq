import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  bearer,
  cookiePair,
  cookiesOf,
  createTestUser,
  csrf,
  db,
  env,
  login,
  newApp,
  ORIGIN,
  PASSWORD,
  resetDatabase,
} from './helpers/app.js';

const EMAIL = 'hr.staff@example.com';
let userId: string;

beforeEach(async () => {
  await resetDatabase();
  userId = (await createTestUser('HR Staff')).id;
});
afterAll(() => db.$disconnect());

async function session() {
  const app = newApp();
  const { accessToken, refreshCookie, response } = await login(app, EMAIL);
  const { token, cookie } = await csrf(app);
  const refresh = (refreshValue = refreshCookie) =>
    request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', [refreshValue, cookie])
      .set('X-CSRF-Token', token);
  return {
    app,
    accessToken,
    refreshCookie,
    csrfToken: token,
    csrfCookie: cookie,
    refresh,
    response,
  };
}

describe('login', () => {
  it('returns the profile and token, and sets a protected refresh cookie', async () => {
    const { response, refreshCookie } = await session();

    expect(response.body.data.user).toMatchObject({ email: EMAIL, roles: ['HR Staff'] });
    expect(response.body.data.user.permissions).toEqual([
      'dashboard.read',
      'employees.manage',
      'employees.read',
      'procurement.request',
    ]);
    const header = cookiesOf(response)[0]!;
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Path=/api/v1/auth');
    expect(header).toContain('SameSite=Lax');
    expect(JSON.stringify(response.body)).not.toContain(refreshCookie.split('=')[1]);
    expect(JSON.stringify(response.body)).not.toContain('argon2');
  });

  it('stores the refresh token only as a hash', async () => {
    const { refreshCookie } = await session();
    const [stored] = await db.refreshToken.findMany();

    expect(stored!.tokenHash).not.toBe(refreshCookie.split('=')[1]);
  });

  it.each([
    ['a wrong password', EMAIL, 'wrong-password-value'],
    ['an unknown email', 'nobody@example.com', PASSWORD],
  ])('gives the same answer for %s', async (_label, email, password) => {
    const response = await request(newApp()).post('/api/v1/auth/login').send({ email, password });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({
      message: 'Invalid email or password',
      error: { code: 'INVALID_CREDENTIALS' },
    });
    expect(await db.auditLog.count({ where: { action: 'LOGIN_FAILED' } })).toBe(1);
  });

  it('rejects a deactivated account', async () => {
    await db.user.update({ where: { id: userId }, data: { isActive: false } });

    const response = await request(newApp())
      .post('/api/v1/auth/login')
      .send({ email: EMAIL, password: PASSWORD });

    expect(response.status).toBe(401);
  });

  it('rate limits repeated failures', async () => {
    const app = newApp();
    const attempt = () =>
      request(app).post('/api/v1/auth/login').send({ email: EMAIL, password: 'bad-password' });
    for (let i = 0; i < 10; i += 1) expect((await attempt()).status).toBe(401);

    const blocked = await attempt();

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});

describe('access token', () => {
  const me = (token?: string) => {
    const call = request(newApp()).get('/api/v1/auth/me');
    return token ? call.set(bearer(token)) : call;
  };
  const sign = (secret: string, expiresAt: number) =>
    new SignJWT()
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('forgeiq')
      .setSubject(userId)
      .setExpirationTime(expiresAt)
      .sign(new TextEncoder().encode(secret));
  const now = () => Math.floor(Date.now() / 1000);

  it('is required, verified and time limited', async () => {
    expect((await me()).status).toBe(401);
    expect((await me('not-a-token')).status).toBe(401);
    expect((await me(await sign('x'.repeat(40), now() + 60))).status).toBe(401);
    expect((await me(await sign(env.JWT_ACCESS_SECRET, now() - 60))).status).toBe(401);
    expect((await me(await sign(env.JWT_ACCESS_SECRET, now() + 60))).status).toBe(200);
  });

  it('stops working as soon as the user is deactivated', async () => {
    const { accessToken } = await session();
    await db.user.update({ where: { id: userId }, data: { isActive: false } });

    expect((await me(accessToken)).status).toBe(401);
  });
});

describe('refresh', () => {
  it('rotates the token and rejects the previous one', async () => {
    const { refresh } = await session();

    const first = await refresh();
    expect(first.status).toBe(200);
    expect(first.body.data.accessToken).toBeDefined();

    expect((await refresh()).status).toBe(401);
    expect((await refresh(cookiePair(first, 'forgeiq_refresh'))).status).toBe(200);
  });

  it('allows a token to be used only once even concurrently', async () => {
    const { refresh } = await session();

    const statuses = (await Promise.all([refresh(), refresh()])).map((r) => r.status);

    expect(statuses.sort()).toEqual([200, 401]);
  });

  it('rejects an expired session', async () => {
    const { refresh } = await session();
    await db.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    expect((await refresh()).status).toBe(401);
  });

  it('requires a matching CSRF token and an allowed origin', async () => {
    const { app, refreshCookie, csrfCookie, csrfToken } = await session();
    const post = (headers: Record<string, string>) =>
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [refreshCookie, csrfCookie])
        .set(headers);

    expect((await post({ Origin: ORIGIN })).status).toBe(403);
    expect((await post({ Origin: ORIGIN, 'X-CSRF-Token': 'a'.repeat(43) })).status).toBe(403);
    expect((await post({ 'X-CSRF-Token': csrfToken })).status).toBe(403);
    expect((await post({ Origin: 'https://evil.example', 'X-CSRF-Token': csrfToken })).status).toBe(
      403,
    );
    expect((await post({ Referer: `${ORIGIN}/settings`, 'X-CSRF-Token': csrfToken })).status).toBe(
      200,
    );
  });
});

describe('logout', () => {
  it('requires CSRF protection, revokes the session and clears cookies', async () => {
    const { app, accessToken, refreshCookie, csrfCookie, csrfToken, refresh } = await session();
    const logout = () =>
      request(app)
        .post('/api/v1/auth/logout')
        .set(bearer(accessToken))
        .set('Origin', ORIGIN)
        .set('Cookie', [refreshCookie, csrfCookie]);

    expect((await logout()).status).toBe(403);
    const response = await logout().set('X-CSRF-Token', csrfToken);

    expect(response.status).toBe(200);
    expect(cookiesOf(response).join()).toContain('forgeiq_refresh=;');
    expect((await refresh()).status).toBe(401);
  });
});

describe('profile and password', () => {
  it('updates only the name of the signed-in user', async () => {
    const { app, accessToken } = await session();
    const patch = (body: object) =>
      request(app).patch('/api/v1/auth/me').set(bearer(accessToken)).send(body);

    expect((await patch({ fullName: 'New Name' })).status).toBe(200);
    expect((await patch({ fullName: 'X', isActive: false })).status).toBe(400);
    expect((await patch({ fullName: 'X', email: 'other@example.com' })).status).toBe(400);
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user).toMatchObject({ fullName: 'New Name', email: EMAIL, isActive: true });
  });

  it('changes the password and ends every session', async () => {
    const { app, accessToken, refresh } = await session();
    const change = (body: object) =>
      request(app).patch('/api/v1/auth/change-password').set(bearer(accessToken)).send(body);
    const newPassword = 'another-long-password';

    expect((await change({ currentPassword: 'wrong', newPassword })).status).toBe(422);
    expect((await change({ currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(400);
    expect((await change({ currentPassword: PASSWORD, newPassword })).status).toBe(200);

    expect((await refresh()).status).toBe(401);
    await expect(login(app, EMAIL)).rejects.toThrow('401');
    await expect(login(app, EMAIL, newPassword)).resolves.toBeDefined();
    expect(JSON.stringify(await db.auditLog.findMany())).not.toContain(newPassword);
  });
});

describe('CORS', () => {
  it('allows only the configured origin', async () => {
    const preflight = (origin: string) =>
      request(newApp())
        .options('/api/v1/auth/refresh')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST');

    expect((await preflight(ORIGIN)).headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(
      (await preflight('https://evil.example')).headers['access-control-allow-origin'],
    ).toBeUndefined();
    // Browsers refuse any method the preflight does not list.
    expect((await preflight(ORIGIN)).headers['access-control-allow-methods']).toContain('PUT');
  });
});
