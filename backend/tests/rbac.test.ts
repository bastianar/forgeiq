import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticate, requirePermission } from '../src/middleware/authenticate.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { requestLogger } from '../src/middleware/request-logger.js';
import { PERMISSIONS } from '../src/shared/constants/permissions.js';
import { createLogger } from '../src/shared/utils/logger.js';
import { bearer, db, env, newApp, resetDatabase, tokenFor } from './helpers/app.js';

const words = (value: string) => value.trim().split(/\s+/);

// Written out from the table in PRD.md, independently of the seed source.
const EXPECTED: Record<string, string[]> = {
  'Super Admin': [...PERMISSIONS],
  'Production Manager': words(`dashboard.read production.read production.create production.update
    production.plan production.start production.complete production.cancel
    production.manage_master inventory.read quality.read maintenance.read procurement.request
    reports.read analytics.read ai.chat`),
  'Warehouse Staff': words(`dashboard.read inventory.read inventory.stock_in inventory.stock_out
    inventory.transfer procurement.request procurement.read procurement.receive ai.chat`),
  'Quality Control': words(`dashboard.read quality.read quality.inspect quality.manage
    production.read inventory.read procurement.request reports.read ai.chat`),
  'Maintenance Staff': words(`dashboard.read maintenance.read maintenance.create
    maintenance.manage production.read procurement.request reports.read ai.chat`),
  'Procurement Staff': words(`dashboard.read procurement.request procurement.read
    procurement.create procurement.update procurement.approve inventory.read reports.read ai.chat`),
  'HR Staff': words(`dashboard.read employees.read employees.manage procurement.request`),
  Executive: words(`dashboard.read production.read inventory.read quality.read maintenance.read
    procurement.read employees.read reports.read analytics.read ai.chat`),
};

const UUID = '00000000-0000-4000-8000-000000000000';
const ADMIN_ENDPOINTS = [
  ['get', '/api/v1/users', 'users.manage'],
  ['post', '/api/v1/users', 'users.manage'],
  ['get', `/api/v1/users/${UUID}`, 'users.manage'],
  ['patch', `/api/v1/users/${UUID}`, 'users.manage'],
  ['get', '/api/v1/roles', 'users.manage'],
  ['patch', `/api/v1/roles/${UUID}/permissions`, 'users.manage'],
  ['get', '/api/v1/audit-logs', 'audit.read'],
  ['get', `/api/v1/audit-logs/${UUID}`, 'audit.read'],
] as const;

/** One route per permission key, guarded by the real middleware. */
function permissionProbe() {
  const app = express();
  app.use(requestLogger(createLogger('test')));
  for (const key of PERMISSIONS) {
    app.get(
      `/${key}`,
      authenticate(db, env.JWT_ACCESS_SECRET),
      requirePermission(key),
      (_req, res) => {
        res.sendStatus(204);
      },
    );
  }
  app.use(errorHandler);
  return app;
}

const tokens: Record<string, string> = {};

beforeAll(async () => {
  await resetDatabase();
  const app = newApp();
  for (const role of Object.keys(EXPECTED)) tokens[role] = await tokenFor(app, role);
});
afterAll(() => db.$disconnect());

describe.each(Object.entries(EXPECTED))('%s', (role, expected) => {
  it('has exactly the documented permissions', async () => {
    const response = await request(newApp()).get('/api/v1/auth/me').set(bearer(tokens[role]!));

    expect(response.body.data.permissions).toEqual([...expected].sort());
  });

  it('is allowed or denied for every permission key', async () => {
    const probe = permissionProbe();
    for (const key of PERMISSIONS) {
      const { status } = await request(probe).get(`/${key}`).set(bearer(tokens[role]!));
      expect(status, key).toBe(expected.includes(key) ? 204 : 403);
    }
  });

  it('can reach administration only with the permission', async () => {
    const app = newApp();
    for (const [method, path, key] of ADMIN_ENDPOINTS) {
      const { status } = await request(app)[method](path).set(bearer(tokens[role]!));
      if (expected.includes(key)) expect([200, 400, 404], path).toContain(status);
      else expect(status, path).toBe(403);
    }
  });
});

describe('anonymous requests', () => {
  it.each(ADMIN_ENDPOINTS)('%s %s is rejected', async (method, path) => {
    expect((await request(newApp())[method](path)).status).toBe(401);
  });
});
