import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLES } from '../src/shared/constants/permissions.js';
import { bearer, db, newApp, resetDatabase, roleId, tokenFor } from './helpers/app.js';

let app: Express;
let admin: string;

beforeEach(async () => {
  await resetDatabase();
  app = newApp();
  admin = await tokenFor(app, 'Super Admin');
});
afterAll(() => db.$disconnect());

const api = (token = admin) => ({
  get: (path: string) => request(app).get(`/api/v1${path}`).set(bearer(token)),
  post: (path: string, body: object) =>
    request(app).post(`/api/v1${path}`).set(bearer(token)).send(body),
  patch: (path: string, body: object) =>
    request(app).patch(`/api/v1${path}`).set(bearer(token)).send(body),
  delete: (path: string) => request(app).delete(`/api/v1${path}`).set(bearer(token)),
});

async function create(path: string, body: object): Promise<string> {
  const response = await api().post(path, body);
  expect(response.body).toMatchObject({ success: true });
  expect(response.status).toBe(201);
  return response.body.data.id as string;
}

const department = () => create('/departments', { name: 'Assembly' });
const employee = async (departmentId: string, employeeNumber = 'EMP-001') =>
  create('/employees', {
    employeeNumber,
    fullName: 'Budi Santoso',
    departmentId,
    position: 'Operator',
    hireDate: '2024-03-01',
  });
const shift = (name = 'Morning', startTime = '07:00', endTime = '15:00') =>
  create('/shifts', { name, startTime, endTime });
const product = (sku = 'BRK-001') =>
  create('/inventory/products', {
    sku,
    name: 'Brake assembly',
    category: 'Braking',
    unit: 'pcs',
    standardCost: '150000.50',
    idealCycleTimeSeconds: '45.5',
  });
const material = (materialCode = 'MAT-001') =>
  create('/inventory/materials', {
    materialCode,
    name: 'Steel sheet',
    unit: 'kg',
    unitCost: 12000,
    minimumStock: '100',
    itemType: 'RAW_MATERIAL',
  });
const line = () =>
  create('/production/lines', { lineCode: 'L-01', name: 'Line 1', capacityPerShift: '500' });

/** One valid create payload per simple resource. */
const PAYLOADS: Record<string, () => Promise<object> | object> = {
  '/departments': () => ({ name: 'Painting' }),
  '/shifts': () => ({ name: 'Night', startTime: '23:00', endTime: '07:00' }),
  '/inventory/products': () => ({
    sku: 'P-1',
    name: 'P',
    category: 'C',
    unit: 'pcs',
    standardCost: '1',
  }),
  '/inventory/materials': () => ({
    materialCode: 'M-1',
    name: 'M',
    unit: 'kg',
    unitCost: '1',
    minimumStock: '0',
    itemType: 'COMPONENT',
  }),
  '/inventory/warehouses': () => ({ warehouseCode: 'W-1', name: 'W', location: 'Karawang' }),
  '/production/lines': () => ({ lineCode: 'L-9', name: 'L', capacityPerShift: '1' }),
  '/maintenance/machines': async () => ({
    machineCode: 'MC-1',
    name: 'Press',
    productionLineId: await line(),
  }),
  '/quality/defect-categories': () => ({ name: 'Scratch', severity: 'LOW' }),
  '/procurement/suppliers': () => ({ supplierCode: 'S-1', name: 'S' }),
};

const DOMAIN: Record<string, { read: string; write: string }> = {
  '/departments': { read: 'employees.read', write: 'employees.manage' },
  '/shifts': { read: 'employees.read', write: 'employees.manage' },
  '/inventory/products': { read: 'inventory.read', write: 'production.manage_master' },
  '/inventory/materials': { read: 'inventory.read', write: 'inventory.manage_master' },
  '/inventory/warehouses': { read: 'inventory.read', write: 'inventory.manage_master' },
  '/production/lines': { read: 'production.read', write: 'production.manage_master' },
  '/maintenance/machines': { read: 'maintenance.read', write: 'maintenance.manage' },
  '/quality/defect-categories': { read: 'quality.read', write: 'quality.manage' },
  '/procurement/suppliers': { read: 'procurement.read', write: 'procurement.create' },
};

describe('role access', () => {
  it('requires authentication', async () => {
    for (const path of [...Object.keys(DOMAIN), '/employees', '/production/boms']) {
      expect((await request(app).get(`/api/v1${path}`)).status, path).toBe(401);
    }
  });

  it.each(DEFAULT_ROLES.map((role) => role.name))('enforces permissions for %s', async (name) => {
    const role = DEFAULT_ROLES.find((candidate) => candidate.name === name)!;
    const has = (key: string) => (role.permissions as readonly string[]).includes(key);
    const token = name === 'Super Admin' ? admin : await tokenFor(app, name);
    for (const [path, { read, write }] of Object.entries(DOMAIN)) {
      const listed = await api(token).get(path);
      expect(listed.status, `GET ${path}`).toBe(has(read) ? 200 : 403);
      const created = await api(token).post(path, await PAYLOADS[path]!());
      expect(created.status, `POST ${path}`).toBe(has(write) ? 201 : 403);
      if (created.status === 201) await db.$executeRaw`TRUNCATE machines, production_lines CASCADE`;
    }
  });

  it('separates supplier creation from supplier updates', async () => {
    const supplierId = await create('/procurement/suppliers', { supplierCode: 'S-1', name: 'S' });
    const staff = await tokenFor(app, 'Procurement Staff');
    await db.rolePermission.deleteMany({
      where: {
        roleId: await roleId('Procurement Staff'),
        permission: { key: 'procurement.update' },
      },
    });
    const response = await api(staff).patch(`/procurement/suppliers/${supplierId}`, { name: 'T' });
    expect(response.status).toBe(403);
  });

  it('has no hard delete for master data', async () => {
    const departmentId = await department();
    expect((await api().delete(`/departments/${departmentId}`)).status).toBe(404);
  });
});

describe('constraints and validation', () => {
  it('rejects duplicate codes and names regardless of letter case', async () => {
    await product('brk-001');
    const duplicateSku = await api().post('/inventory/products', {
      sku: 'BRK-001',
      name: 'Other',
      category: 'C',
      unit: 'pcs',
      standardCost: '1',
    });
    expect(duplicateSku.status).toBe(409);
    expect(duplicateSku.body.error.code).toBe('DUPLICATE_RESOURCE');

    await department();
    expect((await api().post('/departments', { name: 'ASSEMBLY' })).status).toBe(409);
  });

  it('treats %, _ and backslash in names literally', async () => {
    await department();
    expect((await api().post('/departments', { name: 'A_sembly' })).status).toBe(201);
    expect((await api().post('/departments', { name: '%' })).status).toBe(201);
    expect((await api().post('/departments', { name: 'a\\b' })).status).toBe(201);
    expect((await api().post('/departments', { name: 'A\\B' })).status).toBe(409);
  });

  it('rejects dates the database cannot hold', async () => {
    const response = await api().get('/employee-shift-assignments?dateFrom=0000-01-01');
    expect(response.status).toBe(400);
  });

  it('creates the inventory item together with a product or material', async () => {
    const productId = await product();
    const materialId = await material();
    await expect(db.inventoryItem.findUnique({ where: { productId } })).resolves.toMatchObject({
      itemType: 'PRODUCT',
    });
    await expect(db.inventoryItem.findUnique({ where: { materialId } })).resolves.toMatchObject({
      itemType: 'RAW_MATERIAL',
    });
    const fetched = await api().get(`/inventory/materials/${materialId}`);
    expect(fetched.body.data).toMatchObject({ itemType: 'RAW_MATERIAL', unitCost: '12000' });
  });

  it('keeps inventory items consistent in the database itself', async () => {
    await expect(db.inventoryItem.create({ data: { itemType: 'PRODUCT' } })).rejects.toThrow();
  });

  it('round-trips dates, times and exact decimals', async () => {
    const employeeId = await employee(await department());
    expect((await api().get(`/employees/${employeeId}`)).body.data.hireDate).toBe('2024-03-01');
    const shiftId = await shift('Night', '23:00', '07:00');
    expect((await api().get(`/shifts/${shiftId}`)).body.data).toMatchObject({
      startTime: '23:00',
      endTime: '07:00',
    });
    const productId = await product();
    expect((await api().get(`/inventory/products/${productId}`)).body.data).toMatchObject({
      standardCost: '150000.5',
      idealCycleTimeSeconds: '45.5',
    });
  });

  it.each([
    ['/shifts', { name: 'Zero', startTime: '07:00', endTime: '07:00' }, 422],
    ['/shifts', { name: 'Bad', startTime: '24:00', endTime: '07:00' }, 400],
    ['/production/lines', { lineCode: 'L', name: 'L', capacityPerShift: '0' }, 400],
    ['/procurement/suppliers', { supplierCode: 'S', name: 'S', email: 'nope' }, 400],
    ['/procurement/suppliers', { supplierCode: 'S', name: 'S', id: 'x' }, 400],
  ])('rejects invalid input for %s', async (path, body, status) => {
    expect((await api().post(path, body)).status).toBe(status);
  });

  it('does not let PATCH change a machine status or a material item type', async () => {
    const machineId = await create('/maintenance/machines', {
      machineCode: 'MC-1',
      name: 'Press',
      productionLineId: await line(),
    });
    const status = await api().patch(`/maintenance/machines/${machineId}`, { status: 'BREAKDOWN' });
    expect(status.status).toBe(400);
    const materialId = await material();
    const type = await api().patch(`/inventory/materials/${materialId}`, { itemType: 'COMPONENT' });
    expect(type.status).toBe(400);
  });

  it('rejects references to missing or inactive records, keeping existing ones', async () => {
    const departmentId = await department();
    const employeeId = await employee(departmentId);
    await api().patch(`/departments/${departmentId}`, { isActive: false });

    const added = await api().post('/employees', {
      employeeNumber: 'EMP-002',
      fullName: 'Sari',
      departmentId,
      position: 'Operator',
      hireDate: '2024-01-01',
    });
    expect(added.status).toBe(422);
    expect(added.body.message).toBe('Department is inactive');
    // Editing someone already in that department is still possible.
    const edited = await api().patch(`/employees/${employeeId}`, {
      departmentId,
      position: 'Lead',
    });
    expect(edited.status).toBe(200);

    const missing = await api().post('/maintenance/machines', {
      machineCode: 'MC-2',
      name: 'Press',
      productionLineId: '00000000-0000-4000-8000-000000000000',
    });
    expect(missing.status).toBe(422);
  });

  it('records an audit entry with the values before and after', async () => {
    const departmentId = await department();
    await api().patch(`/departments/${departmentId}`, { name: 'Welding' });
    const log = await db.auditLog.findFirstOrThrow({ where: { action: 'DEPARTMENTS_UPDATED' } });
    expect(log).toMatchObject({
      module: 'employees',
      entityId: departmentId,
      previousValue: { name: 'Assembly' },
      newValue: { name: 'Welding' },
    });
  });

  it('searches, filters and paginates', async () => {
    await material('MAT-001');
    await material('MAT-002');
    const third = await material('XYZ-003');
    await api().patch(`/inventory/materials/${third}`, { isActive: false });
    const page = await api().get('/inventory/materials?search=mat&limit=1&sortBy=materialCode');
    expect(page.body.meta).toMatchObject({ totalRecords: 2, totalPages: 2 });
    const inactive = await api().get('/inventory/materials?isActive=false');
    expect(inactive.body.data.map((row: { materialCode: string }) => row.materialCode)).toEqual([
      'XYZ-003',
    ]);
  });
});

describe('shift assignments', () => {
  async function setup() {
    const employeeId = await employee(await department());
    return { employeeId, morning: await shift(), night: await shift('Night', '23:00', '07:00') };
  }

  it('allows one shift per employee per work date', async () => {
    const { employeeId, morning, night } = await setup();
    const workDate = '2026-12-28';
    await create('/employee-shift-assignments', { employeeId, shiftId: morning, workDate });
    const second = await api().post('/employee-shift-assignments', {
      employeeId,
      shiftId: night,
      workDate,
    });
    expect(second.status).toBe(409);

    const other = await create('/employee-shift-assignments', {
      employeeId,
      shiftId: night,
      workDate: '2026-12-29',
    });
    const moved = await api().patch(`/employee-shift-assignments/${other}`, { workDate });
    expect(moved.status).toBe(409);
  });

  it('holds the rule under concurrent requests', async () => {
    const { employeeId, morning } = await setup();
    const body = { employeeId, shiftId: morning, workDate: '2026-12-28' };
    const results = await Promise.all(
      Array.from({ length: 4 }, () => api().post('/employee-shift-assignments', body)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  });

  it('refuses inactive employees and shifts', async () => {
    const { employeeId, morning } = await setup();
    await api().patch(`/employees/${employeeId}`, { employmentStatus: 'RESIGNED' });
    const resigned = await api().post('/employee-shift-assignments', {
      employeeId,
      shiftId: morning,
      workDate: '2026-12-28',
    });
    expect(resigned.status).toBe(422);
  });

  it('removes an assignment and audits it', async () => {
    const { employeeId, morning } = await setup();
    const assignmentId = await create('/employee-shift-assignments', {
      employeeId,
      shiftId: morning,
      workDate: '2026-12-28',
    });
    expect((await api().delete(`/employee-shift-assignments/${assignmentId}`)).status).toBe(200);
    await expect(db.employeeShiftAssignment.count()).resolves.toBe(0);
    await expect(
      db.auditLog.count({ where: { action: 'SHIFT_ASSIGNMENT_REMOVED' } }),
    ).resolves.toBe(1);
  });
});

describe('bills of materials', () => {
  async function setup() {
    const productId = await product();
    const materialId = await material();
    const items = [{ materialId, quantityRequired: '2.5', wastePercentage: '3' }];
    const bomId = await create('/production/boms', { productId, items });
    return { productId, materialId, items, bomId };
  }

  it('numbers versions per product and keeps earlier ones unchanged', async () => {
    const { productId, items, bomId } = await setup();
    expect((await api().post('/production/boms', { productId, items })).status).toBe(409);

    const versions = await Promise.all(
      [1, 2].map(() => api().post(`/production/boms/${bomId}/versions`, { items })),
    );
    expect(versions.map((r) => r.body.data.version).sort()).toEqual([2, 3]);
    const first = await api().get(`/production/boms/${bomId}`);
    expect(first.body.data).toMatchObject({ version: 1, itemCount: 1 });
    expect(first.body.data.items[0]).toMatchObject({
      quantityRequired: '2.5',
      wastePercentage: '3',
    });
  });

  it('validates items', async () => {
    const { materialId, bomId } = await setup();
    const versions = `/production/boms/${bomId}/versions`;
    const item = { materialId, quantityRequired: '1' };
    for (const items of [[], [item, item], [{ materialId, quantityRequired: '0' }]]) {
      expect((await api().post(versions, { items })).status).toBe(400);
    }
    expect(
      (await api().post(versions, { items: [{ ...item, wastePercentage: '-1' }] })).status,
    ).toBe(400);
  });

  it('refuses new references to inactive materials but keeps existing lines', async () => {
    const { materialId, items, bomId } = await setup();
    await api().patch(`/inventory/materials/${materialId}`, { isActive: false });
    expect((await api().post(`/production/boms/${bomId}/versions`, { items })).status).toBe(422);
    const edited = await api().patch(`/production/boms/${bomId}`, {
      items: [{ materialId, quantityRequired: '4' }],
    });
    expect(edited.status).toBe(200);
    expect(edited.body.data.items[0].quantityRequired).toBe('4');
  });

  it('is readable by production.read and writable only with manage_master', async () => {
    const { bomId, items } = await setup();
    const quality = await tokenFor(app, 'Quality Control');
    expect((await api(quality).get(`/production/boms/${bomId}`)).status).toBe(200);
    expect((await api(quality).patch(`/production/boms/${bomId}`, { items })).status).toBe(403);
    const manager = await tokenFor(app, 'Production Manager');
    expect((await api(manager).patch(`/production/boms/${bomId}`, { items })).status).toBe(200);
  });
});

describe('user to employee link', () => {
  it('links an active employee to at most one user', async () => {
    const employeeId = await employee(await department());
    const user = (email: string) => ({
      fullName: 'Budi',
      email,
      password: 'a-long-enough-password',
      employeeId,
    });
    const roles = async () => [await roleId('Executive')];
    const first = await api().post('/users', {
      ...user('a@example.com'),
      roleIds: await roles(),
    });
    expect(first.status).toBe(201);
    expect(first.body.data.employee).toMatchObject({ employeeNumber: 'EMP-001' });
    const second = await api().post('/users', {
      ...user('b@example.com'),
      roleIds: await roles(),
    });
    expect(second.status).toBe(409);
    const unlinked = await api().patch(`/users/${first.body.data.id}`, { employeeId: null });
    expect(unlinked.body.data.employee).toBeNull();
  });
});
