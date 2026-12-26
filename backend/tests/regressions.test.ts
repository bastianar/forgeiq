import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  bearer,
  cookiePair,
  createTestUser,
  csrf,
  db,
  login,
  newApp,
  ORIGIN,
  PASSWORD,
  resetDatabase,
  roleId,
} from './helpers/app.js';

beforeEach(resetDatabase);
afterAll(() => db.$disconnect());

const liveSessions = (userId: string) =>
  db.refreshToken.count({ where: { userId, revokedAt: null } });

async function signedIn(role = 'Executive', email?: string) {
  const app = newApp();
  const user = await createTestUser(role, email);
  const { accessToken, refreshCookie } = await login(app, user.email);
  const { token, cookie } = await csrf(app);
  const post = (path: string, refresh = refreshCookie) =>
    request(app)
      .post(`/api/v1/auth/${path}`)
      .set('Origin', ORIGIN)
      .set('Cookie', [refresh, cookie])
      .set('X-CSRF-Token', token);
  return { app, user, accessToken, post };
}

describe('sessions under concurrency', () => {
  it.each(['refresh', 'login'])(
    'leaves no session behind when %s overlaps a password change',
    async (racer) => {
      for (let run = 0; run < 8; run += 1) {
        await resetDatabase();
        const { app, user, accessToken, post } = await signedIn();
        const change = request(app)
          .patch('/api/v1/auth/change-password')
          .set(bearer(accessToken))
          .send({ currentPassword: PASSWORD, newPassword: 'another-long-password' });
        const other =
          racer === 'refresh'
            ? post('refresh')
            : request(app).post('/api/v1/auth/login').send({
                email: user.email,
                password: PASSWORD,
              });

        const [changed] = await Promise.all([change, other]);

        expect(changed.status).toBe(200);
        expect(await liveSessions(user.id)).toBe(0);
      }
    },
  );

  it('ends every session when logout arrives with an already rotated token', async () => {
    const { user, accessToken, post } = await signedIn();
    const rotated = await post('refresh');
    const successor = cookiePair(rotated, 'forgeiq_refresh');

    const response = await post('logout').set(bearer(accessToken));

    expect(response.status).toBe(200);
    expect(await liveSessions(user.id)).toBe(0);
    expect((await post('refresh', successor)).status).toBe(401);
  });
});

describe('administration under concurrency', () => {
  it('does not merge two simultaneous role updates', async () => {
    const { app, accessToken } = await signedIn('Super Admin');
    const role = await roleId('Executive');
    const set = (permissionKeys: string[]) =>
      request(app)
        .patch(`/api/v1/roles/${role}/permissions`)
        .set(bearer(accessToken))
        .send({ permissionKeys });
    const first = ['dashboard.read', 'audit.read'];
    const second = ['reports.read'];

    for (let run = 0; run < 10; run += 1) {
      const results = await Promise.all([set(first), set(second)]);

      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const stored = await db.rolePermission.count({ where: { roleId: role } });
      expect([first.length, second.length]).toContain(stored);
    }
  });

  it('handles overlapping user updates without server errors', async () => {
    const { app, accessToken } = await signedIn('Super Admin');
    const target = await createTestUser('Executive');
    const rename = (fullName: string) =>
      request(app).patch(`/api/v1/users/${target.id}`).set(bearer(accessToken)).send({ fullName });

    const results = await Promise.all(['A', 'B', 'C', 'D'].map(rename));

    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
  });
});

describe('input edge cases', () => {
  it('treats an uppercase id as the same user in the self check', async () => {
    const { app, user, accessToken } = await signedIn('Super Admin');
    await createTestUser('Super Admin', 'second.admin@example.com');

    const response = await request(app)
      .patch(`/api/v1/users/${user.id.toUpperCase()}`)
      .set(bearer(accessToken))
      .send({ isActive: false });

    expect(response.status).toBe(409);
  });

  it('rejects NUL characters as invalid input', async () => {
    const { app, accessToken } = await signedIn('Super Admin');

    const signIn = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'a\u0000@example.com', password: PASSWORD });
    const search = await request(app).get('/api/v1/users?search=%00').set(bearer(accessToken));

    expect([signIn.status, search.status]).toEqual([400, 400]);
  });
});
