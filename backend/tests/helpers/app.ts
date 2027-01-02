import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { parseEnv, type Env } from '../../src/config/env.js';
import { seedIdentity } from '../../src/modules/users/identity.seed.js';
import { createDatabase, type Database } from '../../src/shared/db/prisma.js';
import { hashPassword } from '../../src/shared/utils/password.js';
import { testDatabaseUrl } from './database-url.js';

export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'correct-horse-battery';

export const env: Env = parseEnv({
  NODE_ENV: 'test',
  FRONTEND_URL: ORIGIN,
  DATABASE_URL: testDatabaseUrl(),
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdefgh',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdefg',
});

export const db: Database = createDatabase(env.DATABASE_URL);

/** A new app per test keeps the in-memory rate limiters independent. */
export const newApp = (): Express => createApp({ env, db });

/** Empties all tables and recreates the default roles. */
export async function resetDatabase(): Promise<void> {
  await db.$executeRaw`TRUNCATE audit_logs, refresh_tokens, user_roles, role_permissions, users, roles, permissions,
    employee_shift_assignments, employees, departments, shifts, bom_items, bom_headers,
    inventory_items, products, materials, machines, production_lines, warehouses, suppliers,
    defect_categories, inventory_balances, inventory_transactions, inventory_reservations,
    goods_receipt_items, goods_receipts, purchase_order_items, purchase_orders, requisition_items,
    purchase_requisitions,
    material_consumptions, production_results, production_batches,
    production_order_schedule_allocations, production_orders, production_schedule_exclusions,
    production_line_schedules, corrective_actions, defect_records, quality_inspections, machine_downtime,
    machine_readiness_verifications, maintenance_work_orders, ai_messages, ai_conversations`;
  await seedIdentity(db);
}

export async function roleId(name: string): Promise<string> {
  return (await db.role.findUniqueOrThrow({ where: { name } })).id;
}

export async function createTestUser(roleName: string, email?: string) {
  const address = email ?? `${roleName.toLowerCase().replaceAll(' ', '.')}@example.com`;
  return db.user.create({
    data: {
      fullName: roleName,
      email: address,
      passwordHash: await hashPassword(PASSWORD),
      roles: { create: { roleId: await roleId(roleName) } },
    },
  });
}

export function cookiesOf(response: request.Response): string[] {
  const header: unknown = response.headers['set-cookie'];
  return Array.isArray(header) ? (header as string[]) : [];
}

export function cookiePair(response: request.Response, name: string): string {
  const cookie = cookiesOf(response).find((value) => value.startsWith(`${name}=`));
  if (!cookie) throw new Error(`Cookie ${name} was not set`);
  return cookie.split(';')[0]!;
}

export async function login(app: Express, email: string, password = PASSWORD) {
  const response = await request(app).post('/api/v1/auth/login').send({ email, password });
  if (response.status !== 200) throw new Error(`Login failed with ${response.status}`);
  return {
    response,
    accessToken: response.body.data.accessToken as string,
    refreshCookie: cookiePair(response, 'forgeiq_refresh'),
  };
}

export async function csrf(app: Express) {
  const response = await request(app).get('/api/v1/auth/csrf');
  return {
    token: response.body.data.csrfToken as string,
    cookie: cookiePair(response, 'forgeiq_csrf'),
  };
}

export async function tokenFor(app: Express, roleName: string): Promise<string> {
  const user = await createTestUser(roleName);
  return (await login(app, user.email)).accessToken;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
