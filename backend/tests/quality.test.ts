import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer, createTestUser, db, login, newApp, resetDatabase } from './helpers/app.js';

let app: Express;
let quality: string;
let viewer: string;
let warehouseStaff: string;
let employee: string;
let ids: { product: string; batch: string; warehouse: string; category: string };

async function userToken(role: string, withEmployee = true) {
  const user = await createTestUser(role);
  if (withEmployee) {
    const department = await db.department.create({ data: { name: role } });
    const created = await db.employee.create({
      data: {
        employeeNumber: `E-${user.id.slice(0, 8)}`,
        fullName: role,
        departmentId: department.id,
        position: role,
        hireDate: new Date('2024-01-01'),
      },
    });
    await db.user.update({ where: { id: user.id }, data: { employeeId: created.id } });
    employee = created.id;
  }
  return (await login(app, user.email)).accessToken;
}

/** A finished batch of 100 units waiting in WORK_IN_PROGRESS. */
async function makeBatch(quantity: number) {
  const user = await db.user.findFirstOrThrow();
  const product = await db.product.create({
    data: {
      sku: 'P-1',
      name: 'Bracket',
      category: 'Part',
      unit: 'pcs',
      standardCost: 1,
      inventoryItem: { create: { itemType: 'PRODUCT' } },
    },
    include: { inventoryItem: true },
  });
  const warehouse = await db.warehouse.create({
    data: { warehouseCode: 'WIP', name: 'WIP', location: 'Karawang' },
  });
  const bom = await db.bomHeader.create({ data: { productId: product.id, version: 1 } });
  const line = await db.productionLine.create({
    data: { lineCode: 'L-1', name: 'Line', capacityPerShift: 500 },
  });
  const order = await db.productionOrder.create({
    data: {
      orderNumber: 'MO-T',
      productId: product.id,
      bomId: bom.id,
      productionLineId: line.id,
      outputWarehouseId: warehouse.id,
      targetQuantity: quantity,
      plannedStartDate: new Date('2026-12-01'),
      plannedEndDate: new Date('2026-12-01'),
      status: 'COMPLETED',
      createdById: user.id,
    },
  });
  const batch = await db.productionBatch.create({
    data: {
      batchNumber: 'B-1',
      productionOrderId: order.id,
      productId: product.id,
      quantityProduced: quantity,
      productionDate: new Date('2026-12-01'),
    },
  });
  await db.inventoryBalance.create({
    data: {
      inventoryItemId: product.inventoryItem!.id,
      warehouseId: warehouse.id,
      status: 'WORK_IN_PROGRESS',
      quantityOnHand: quantity,
    },
  });
  return { product: product.id, batch: batch.id, warehouse: warehouse.id };
}

beforeEach(async () => {
  await resetDatabase();
  app = newApp();
  warehouseStaff = await userToken('Warehouse Staff', false);
  viewer = await userToken('Production Manager', false);
  quality = await userToken('Quality Control');
  const category = await db.defectCategory.create({ data: { name: 'Burr', severity: 'MEDIUM' } });
  ids = { ...(await makeBatch(100)), category: category.id };
});
afterAll(() => db.$disconnect());

const url = (path: string) => `/api/v1/quality/${path}`;
const get = (path: string, token = quality) => request(app).get(url(path)).set(bearer(token));
const post = (path: string, body?: object, token = quality) =>
  request(app).post(url(path)).set(bearer(token)).send(body);
const patch = (path: string, body: object, token = quality) =>
  request(app).patch(url(path)).set(bearer(token)).send(body);

const quantities = (passed: number, failed = 0, rework = 0) => ({
  inspectedQuantity: String(passed + failed + rework),
  passedQuantity: String(passed),
  failedQuantity: String(failed),
  reworkQuantity: String(rework),
});

async function draft(values: object, extra: object = {}) {
  const response = await post('inspections', { batchId: ids.batch, ...values, ...extra });
  expect(response.status).toBe(201);
  return response.body.data.id as string;
}

async function submitted(values: object, extra: object = {}) {
  const id = await draft(values, extra);
  const response = await post(`inspections/${id}/submit`);
  expect(response.status).toBe(200);
  return id;
}

const rework = (id: string, quantity: string, idempotencyKey = randomUUID()) =>
  post(`inspections/${id}/complete-rework`, { quantity, idempotencyKey });

/** On-hand per status; the sum must always be the 100 that were produced. */
async function stock() {
  const rows = await db.inventoryBalance.findMany();
  const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.quantityOnHand)]));
  expect(rows.reduce((sum, r) => sum + Number(r.quantityOnHand), 0)).toBe(100);
  return {
    wip: by.WORK_IN_PROGRESS ?? 0,
    ok: by.AVAILABLE ?? 0,
    bad: by.QUARANTINED ?? 0,
    rework: by.REWORK ?? 0,
    hold: by.QC_HOLD ?? 0,
  };
}

describe('inspection', () => {
  it('keeps a draft away from stock and releases it once on submit', async () => {
    const id = await draft(quantities(60, 10, 5), {
      defects: [{ defectCategoryId: ids.category, quantity: '18', description: 'Tepi' }],
    });
    expect((await stock()).wip).toBe(100);

    const first = await post(`inspections/${id}/submit`);
    expect(first.body.data).toMatchObject({ status: 'PARTIALLY_PASSED' });
    expect(first.body.data.submittedAt).not.toBeNull();
    expect((await post(`inspections/${id}/submit`)).status).toBe(200);
    expect(await stock()).toEqual({ wip: 25, ok: 60, bad: 10, rework: 5, hold: 0 });
    expect((await patch(`inspections/${id}`, quantities(75))).status).toBe(409);

    const moves = await db.inventoryTransaction.findMany({
      where: { referenceType: 'QC_INSPECTION', referenceId: id },
    });
    expect(moves).toHaveLength(3);
  });

  it('derives each outcome from the quantities', async () => {
    for (const [values, status] of [
      [quantities(1), 'PASSED'],
      [quantities(0, 1), 'FAILED'],
      [quantities(0, 0, 1), 'REWORK_REQUIRED'],
    ] as const) {
      const id = await submitted(values);
      expect((await get(`inspections/${id}`)).body.data.status).toBe(status);
    }
  });

  it('rejects quantities that do not add up, or exceed what is left', async () => {
    const wrong = await post('inspections', {
      batchId: ids.batch,
      ...quantities(5),
      passedQuantity: '4',
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.code).toBe('QUALITY_QUANTITY_MISMATCH');

    const big = await draft(quantities(70));
    const second = await draft(quantities(70));
    const results = await Promise.all([big, second].map((id) => post(`inspections/${id}/submit`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await stock()).toMatchObject({ wip: 30, ok: 70 });
  });

  it('can be edited while pending, and needs an employee record to make', async () => {
    const id = await draft(quantities(10));
    const edited = await patch(`inspections/${id}`, { ...quantities(8, 2), notes: 'Ulang' });
    expect(edited.body.data).toMatchObject({ inspectedQuantity: '10', failedQuantity: '2' });

    const user = await db.user.findFirstOrThrow({ where: { fullName: 'Quality Control' } });
    await db.user.update({ where: { id: user.id }, data: { employeeId: null } });
    expect((await post('inspections', { batchId: ids.batch, ...quantities(1) })).status).toBe(403);
  });

  it('enforces permissions', async () => {
    const body = { batchId: ids.batch, ...quantities(1) };
    expect((await post('inspections', body, viewer)).status).toBe(403);
    expect((await get('inspections', viewer)).status).toBe(200);
    expect((await get('inspections', warehouseStaff)).status).toBe(403);
  });
});

describe('rework and reinspection', () => {
  it('moves repaired units through QC hold, partially and repeatedly', async () => {
    const first = await submitted(quantities(70, 0, 30));
    const again = { reinspectionOfId: first };
    // Nothing is repaired yet.
    const early = await draft(quantities(1), again);
    expect((await post(`inspections/${early}/submit`)).status).toBe(409);

    const key = randomUUID();
    expect((await rework(first, '20', key)).status).toBe(201);
    expect((await rework(first, '20', key)).status).toBe(200);
    expect((await rework(first, '19', key)).status).toBe(409);
    expect((await rework(first, '11')).status).toBe(409);
    expect(await stock()).toEqual({ wip: 0, ok: 70, bad: 0, rework: 10, hold: 20 });

    const second = await submitted(quantities(10, 2, 3), again);
    expect(await stock()).toEqual({ wip: 0, ok: 80, bad: 2, rework: 13, hold: 5 });
    const tooMany = await draft(quantities(6), again);
    expect((await post(`inspections/${tooMany}/submit`)).status).toBe(409);

    // The 3 sent back again belong to the second inspection.
    expect((await rework(second, '3')).status).toBe(201);
    await submitted(quantities(3), { reinspectionOfId: second });
    await submitted(quantities(5), again);
    expect((await rework(first, '10')).status).toBe(201);
    await submitted(quantities(8, 2), again);
    expect(await stock()).toEqual({ wip: 0, ok: 96, bad: 4, rework: 0, hold: 0 });

    const detail = (await get(`inspections/${first}`)).body.data;
    expect(detail).toMatchObject({ reworkRemaining: '0', awaitingReinspection: '0' });

    // Reinspected units are counted once.
    const analysis = (await get('analysis')).body.data;
    expect(analysis).toMatchObject({ passed: '96', failed: '4', passRate: '96', defectRate: '4' });
    const batches = (await get('batches')).body.data;
    expect(batches[0]).toMatchObject({
      uninspected: '0',
      inRework: '0',
      onHold: '0',
      passed: '96',
      quarantined: '4',
    });
    expect((await get('batches?unresolved=true')).body.data).toHaveLength(0);
  });

  it('keeps the remainder unreleased and reports no rate without decisions', async () => {
    expect((await get('analysis')).body.data).toMatchObject({ passRate: null, defectRate: null });
    await submitted(quantities(0, 0, 40));
    const batches = (await get('batches?unresolved=true')).body.data;
    expect(batches[0]).toMatchObject({ uninspected: '60', inRework: '40', passed: '0' });
    expect(await stock()).toMatchObject({ wip: 60, rework: 40, ok: 0 });
  });

  it('refuses a reinspection of a draft or a completion before submit', async () => {
    const id = await draft(quantities(0, 0, 5));
    expect((await rework(id, '1')).status).toBe(409);
    const response = await post('inspections', {
      batchId: ids.batch,
      reinspectionOfId: id,
      ...quantities(1),
    });
    expect(response.status).toBe(422);
  });
});

describe('guards', () => {
  it('refuses to submit a draft that changed since it was read', async () => {
    const id = await draft(quantities(5));
    const seen = (await get(`inspections/${id}`)).body.data.updatedAt as string;
    await patch(`inspections/${id}`, quantities(9));
    const stale = await post(`inspections/${id}/submit`, { expectedUpdatedAt: seen });
    expect(stale.status).toBe(409);
    expect((await stock()).wip).toBe(100);
  });

  it('keeps product stock awaiting quality control in its warehouse', async () => {
    const item = await db.inventoryItem.findUniqueOrThrow({ where: { productId: ids.product } });
    const elsewhere = await db.warehouse.create({
      data: { warehouseCode: 'WH-X', name: 'Elsewhere', location: 'Karawang' },
    });
    const response = await request(app)
      .post('/api/v1/inventory/transfers')
      .set(bearer(await userToken('Super Admin', false)))
      .send({
        itemId: item.id,
        fromWarehouseId: ids.warehouse,
        toWarehouseId: elsewhere.id,
        status: 'WORK_IN_PROGRESS',
        quantity: '1',
        idempotencyKey: randomUUID(),
      });
    expect(response.status).toBe(422);
    expect((await stock()).wip).toBe(100);
  });

  it('keeps manual reclassification from posing as a QC decision', async () => {
    const item = await db.inventoryItem.findUniqueOrThrow({ where: { productId: ids.product } });
    const admin = await userToken('Super Admin', false);
    const response = await request(app)
      .post('/api/v1/inventory/reclassifications')
      .set(bearer(admin))
      .send({
        itemId: item.id,
        warehouseId: ids.warehouse,
        fromStatus: 'WORK_IN_PROGRESS',
        toStatus: 'AVAILABLE',
        quantity: '1',
        reason: 'x',
        referenceType: 'QC_INSPECTION',
        referenceId: randomUUID(),
        idempotencyKey: randomUUID(),
      });
    expect(response.status).toBe(400);
    expect((await stock()).wip).toBe(100);
  });
});

describe('defects and corrective actions', () => {
  it('lists defects of submitted inspections and tracks actions', async () => {
    const id = await draft(quantities(9, 1), {
      defects: [{ defectCategoryId: ids.category, quantity: '2' }],
    });
    expect((await get('defects')).body.data).toHaveLength(0);
    const action = { inspectionId: id, description: 'Asah ulang pisau', assignedToId: employee };
    expect((await post('corrective-actions', action)).status).toBe(422);
    await post(`inspections/${id}/submit`);
    expect((await get('defects?severity=MEDIUM')).body.data).toHaveLength(1);
    expect((await get('defects?from=2027-01-01')).body.data).toHaveLength(0);
    expect((await get('analysis')).body.data.byCategory[0]).toMatchObject({
      name: 'Burr',
      quantity: '2',
    });

    const created = await post('corrective-actions', action);
    expect(created.status).toBe(201);
    const path = `corrective-actions/${created.body.data.id as string}`;
    const done = await patch(path, { status: 'COMPLETED' });
    expect(done.body.data.completedAt).not.toBeNull();
    expect((await patch(path, { status: 'OPEN' })).status).toBe(409);
    expect((await get('assignee-options')).body.data).toHaveLength(1);
  });
});
