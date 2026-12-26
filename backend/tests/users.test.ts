import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { seedIdentity } from '../src/modules/users/identity.seed.js';
import {
  bearer,
  createTestUser,
  db,
  login,
  newApp,
  PASSWORD,
  resetDatabase,
  roleId,
} from './helpers/app.js';

let app: Express;
let admin: string;
let adminId: string;

beforeEach(async () => {
  await resetDatabase();
  app = newApp();
  const user = await createTestUser('Super Admin');
  adminId = user.id;
  admin = (await login(app, user.email)).accessToken;
});
afterAll(() => db.$disconnect());

const call = (method: 'get' | 'post' | 'patch', path: string, token = admin) =>
  request(app)[method](`/api/v1${path}`).set(bearer(token));

async function newUserBody(role = 'Executive') {
  return {
    fullName: 'Dewi Lestari',
    email: 'Dewi@Example.com',
    password: PASSWORD,
    roleIds: [await roleId(role)],
  };
}

/** Gives HR Staff `users.manage`, to act as a limited administrator. */
async function limitedAdmin() {
  const role = await roleId('HR Staff');
  const permission = await db.permission.findUniqueOrThrow({ where: { key: 'users.manage' } });
  await db.rolePermission.create({ data: { roleId: role, permissionId: permission.id } });
  const user = await createTestUser('HR Staff');
  return (await login(app, user.email)).accessToken;
}

describe('users', () => {
  it('creates, lists and returns users without password data', async () => {
    const created = await call('post', '/users').send(await newUserBody());
    expect(created.status).toBe(201);
    expect(created.body.data.email).toBe('dewi@example.com');

    const list = await call('get', '/users?search=dewi&limit=1');
    expect(list.body.meta).toEqual({ page: 1, limit: 1, totalRecords: 1, totalPages: 1 });
    expect(JSON.stringify([created.body, list.body])).not.toContain('argon2');

    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'USER_CREATED' } });
    expect(audit.userId).toBe(adminId);
    expect(JSON.stringify(audit)).not.toContain(PASSWORD);
  });

  it('rejects duplicates, unknown sort fields and unknown properties', async () => {
    await call('post', '/users').send(await newUserBody());

    expect((await call('post', '/users').send(await newUserBody())).status).toBe(409);
    expect((await call('get', '/users?sortBy=passwordHash')).status).toBe(400);
    const extra = { ...(await newUserBody()), passwordHash: 'x' };
    expect((await call('post', '/users').send(extra)).status).toBe(400);
  });

  it('ends the sessions of a deactivated user', async () => {
    const target = await createTestUser('Executive');
    const { accessToken } = await login(app, target.email);

    const response = await call('patch', `/users/${target.id}`).send({ isActive: false });

    expect(response.status).toBe(200);
    expect((await call('get', '/auth/me', accessToken)).status).toBe(401);
    expect(await db.refreshToken.count({ where: { userId: target.id, revokedAt: null } })).toBe(0);
  });

  it('stops administrators from deactivating or re-roling themselves', async () => {
    expect((await call('patch', `/users/${adminId}`).send({ isActive: false })).status).toBe(409);
    const roleIds = [await roleId('Executive')];
    expect((await call('patch', `/users/${adminId}`).send({ roleIds })).status).toBe(409);
  });

  it('stops a limited administrator from gaining or taking over access', async () => {
    const limited = await limitedAdmin();
    const escalate = await call('post', '/users', limited).send(await newUserBody('Super Admin'));
    expect(escalate.status).toBe(403);

    const takeover = await call('patch', `/users/${adminId}`, limited).send({
      email: 'taken@example.com',
    });
    expect(takeover.status).toBe(403);
    expect(await db.user.count()).toBe(2);
  });
});

describe('roles', () => {
  it('changes permissions, takes effect at once and is audited', async () => {
    const target = await createTestUser('Executive');
    const { accessToken } = await login(app, target.email);
    const role = await roleId('Executive');

    const response = await call('patch', `/roles/${role}/permissions`).send({
      permissionKeys: ['audit.read'],
    });

    expect(response.status).toBe(200);
    expect((await call('get', '/audit-logs', accessToken)).status).toBe(200);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'ROLE_PERMISSIONS_UPDATED' },
    });
    expect(audit.newValue).toEqual({ permissions: ['audit.read'] });
  });

  it('accepts only documented keys and keeps Super Admin fixed', async () => {
    const executive = await roleId('Executive');
    const superAdmin = await roleId('Super Admin');

    expect(
      (
        await call('patch', `/roles/${executive}/permissions`).send({
          permissionKeys: ['everything.write'],
        })
      ).status,
    ).toBe(400);
    expect(
      (await call('patch', `/roles/${superAdmin}/permissions`).send({ permissionKeys: [] })).status,
    ).toBe(409);
  });

  it('stops a limited administrator from granting what they do not hold', async () => {
    const limited = await limitedAdmin();
    const executive = await roleId('Executive');
    const current = (await call('get', '/roles')).body.data.find(
      (role: { id: string }) => role.id === executive,
    ).permissions as string[];

    const response = await call('patch', `/roles/${executive}/permissions`, limited).send({
      permissionKeys: [...current, 'audit.read'],
    });

    expect(response.status).toBe(403);
  });
});

describe('audit log', () => {
  it('filters by action and date and returns one record', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
    const list = await call('get', `/audit-logs?action=LOGIN&startDate=${today}&endDate=${today}`);

    expect(list.body.meta.totalRecords).toBe(1);
    const one = await call('get', `/audit-logs/${list.body.data[0].id}`);
    expect(one.body.data.user.id).toBe(adminId);
    expect((await call('get', '/audit-logs?endDate=2000-01-01')).body.data).toEqual([]);
  });
});

describe('seed', () => {
  it('is repeatable and keeps administrator changes', async () => {
    const executive = await roleId('Executive');
    await call('patch', `/roles/${executive}/permissions`).send({ permissionKeys: [] });
    const credentials = { email: 'seed@example.com', password: PASSWORD };

    await seedIdentity(db, credentials);
    await seedIdentity(db, { ...credentials, password: 'a-different-password' });

    expect(await db.rolePermission.count({ where: { roleId: executive } })).toBe(0);
    expect(await db.role.count()).toBe(8);
    await expect(login(app, credentials.email)).resolves.toBeDefined();
  });
});
