import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer, createTestUser, db, login, newApp, resetDatabase } from './helpers/app.js';

let app: Express;
let tokens: Record<'admin' | 'buyer' | 'warehouse' | 'production' | 'quality', string>;
let steel: string;
let bolt: string;
let supplier: string;
let store: string;

async function userToken(role: string, withEmployee = true) {
  const user = await createTestUser(role);
  if (withEmployee) {
    const department = await db.department.upsert({
      where: { name: role },
      create: { name: role },
      update: {},
    });
    const employee = await db.employee.create({
      data: {
        employeeNumber: `E-${user.id.slice(0, 8)}`,
        fullName: role,
        departmentId: department.id,
        position: role,
        hireDate: new Date('2024-01-01'),
      },
    });
    await db.user.update({ where: { id: user.id }, data: { employeeId: employee.id } });
  }
  return (await login(app, user.email)).accessToken;
}

beforeEach(async () => {
  await resetDatabase();
  app = newApp();
  tokens = {
    admin: await userToken('Super Admin'),
    buyer: await userToken('Procurement Staff'),
    warehouse: await userToken('Warehouse Staff'),
    production: await userToken('Production Manager'),
    quality: await userToken('Quality Control'),
  };
  const material = (materialCode: string) =>
    db.material.create({
      data: {
        materialCode,
        name: materialCode,
        unit: 'kg',
        unitCost: '1000',
        minimumStock: '0',
        inventoryItem: { create: { itemType: 'RAW_MATERIAL' } },
      },
    });
  steel = (await material('RM-1')).id;
  bolt = (await material('RM-2')).id;
  supplier = (await db.supplier.create({ data: { supplierCode: 'S-1', name: 'Pemasok' } })).id;
  store = (
    await db.warehouse.create({ data: { warehouseCode: 'WH', name: 'WH', location: 'Karawang' } })
  ).id;
});
afterAll(() => db.$disconnect());

const url = (path: string) => `/api/v1/procurement/${path}`;
const get = (path: string, token: string) => request(app).get(url(path)).set(bearer(token));
const post = (path: string, token: string, body?: object) =>
  request(app).post(url(path)).set(bearer(token)).send(body);
const patch = (path: string, token: string, body: object) =>
  request(app).patch(url(path)).set(bearer(token)).send(body);

const lines = () => [
  { materialId: steel, requestedQuantity: '10' },
  { materialId: bolt, requestedQuantity: '4' },
];

async function requisition(owner = tokens.production, approve = true) {
  const created = await post('requisitions', owner, { items: lines() });
  expect(created.status).toBe(201);
  const id = created.body.data.id as string;
  if (approve) {
    expect((await post(`requisitions/${id}/submit`, owner)).status).toBe(200);
    expect((await post(`requisitions/${id}/approve`, tokens.admin)).status).toBe(200);
  }
  return id;
}

const orderBody = (requisitionId: string) => ({
  requisitionId,
  supplierId: supplier,
  orderDate: '2026-12-01',
  items: [
    { materialId: steel, orderedQuantity: '10', unitPrice: '2500.50' },
    { materialId: bolt, orderedQuantity: '4', unitPrice: '100' },
  ],
});

async function sentOrder() {
  const created = await post('purchase-orders', tokens.buyer, orderBody(await requisition()));
  expect(created.status).toBe(201);
  const id = created.body.data.id as string;
  expect((await post(`purchase-orders/${id}/submit`, tokens.buyer)).status).toBe(200);
  expect((await post(`purchase-orders/${id}/approve`, tokens.admin)).status).toBe(200);
  expect((await post(`purchase-orders/${id}/send`, tokens.buyer)).status).toBe(200);
  const items = await db.purchaseOrderItem.findMany({ where: { purchaseOrderId: id } });
  const lineOf = (materialId: string) => items.find((item) => item.materialId === materialId)!.id;
  return { id, steelLine: lineOf(steel), boltLine: lineOf(bolt) };
}

const receiptLine = (purchaseOrderItemId: string, accepted: number, rejected = 0) => ({
  purchaseOrderItemId,
  receivedQuantity: String(accepted + rejected),
  acceptedQuantity: String(accepted),
  rejectedQuantity: String(rejected),
});

const receive = (purchaseOrderId: string, items: object[]) =>
  post('goods-receipts', tokens.warehouse, { purchaseOrderId, warehouseId: store, items });

async function stockOf(materialId: string) {
  const balance = await db.inventoryBalance.findFirst({
    where: { item: { materialId }, status: 'AVAILABLE' },
  });
  return Number(balance?.quantityOnHand ?? 0);
}

describe('purchase requisitions', () => {
  it('derives requester and department and keeps requesters to their own', async () => {
    const id = await requisition(tokens.production, false);
    const mine = await get(`requisitions/${id}`, tokens.production);
    expect(mine.body.data.department.name).toBe('Production Manager');
    expect((await get(`requisitions/${id}`, tokens.quality)).status).toBe(404);
    expect((await get('requisitions', tokens.quality)).body.data).toHaveLength(0);
    expect((await get('requisitions', tokens.buyer)).body.data).toHaveLength(1);
    expect((await post(`requisitions/${id}/submit`, tokens.quality)).status).toBe(404);
    const spoofed = await post('requisitions', tokens.quality, {
      items: lines(),
      departmentId: steel,
    });
    expect(spoofed.status).toBe(400);
  });

  it('requires an active employee record', async () => {
    const orphan = await userToken('HR Staff', false);
    expect((await post('requisitions', orphan, { items: lines() })).status).toBe(422);
  });

  it('edits drafts only and never lets the requester approve', async () => {
    const id = await requisition(tokens.admin, false);
    expect((await patch(`requisitions/${id}`, tokens.admin, { notes: 'x' })).status).toBe(200);
    await post(`requisitions/${id}/submit`, tokens.admin);
    expect((await patch(`requisitions/${id}`, tokens.admin, { notes: 'y' })).status).toBe(409);
    expect((await post(`requisitions/${id}/cancel`, tokens.admin)).status).toBe(409);
    for (const action of ['approve', 'reject']) {
      expect((await post(`requisitions/${id}/${action}`, tokens.admin)).status).toBe(403);
    }
    expect((await post(`requisitions/${id}/reject`, tokens.buyer)).status).toBe(200);
  });

  it('does not let anyone who edited or submitted it decide', async () => {
    for (const touch of ['patch', 'submit'] as const) {
      const id = await requisition(tokens.production, false);
      if (touch === 'patch') {
        await patch(`requisitions/${id}`, tokens.buyer, { notes: 'changed' });
        await post(`requisitions/${id}/submit`, tokens.production);
      } else {
        await post(`requisitions/${id}/submit`, tokens.buyer);
      }
      expect((await post(`requisitions/${id}/approve`, tokens.buyer)).status).toBe(403);
      expect((await post(`requisitions/${id}/approve`, tokens.admin)).status).toBe(200);
    }
    const order = await post('purchase-orders', tokens.buyer, orderBody(await requisition()));
    const orderId = order.body.data.id as string;
    await patch(`purchase-orders/${orderId}`, tokens.admin, { orderDate: '2026-12-02' });
    await post(`purchase-orders/${orderId}/submit`, tokens.buyer);
    expect((await post(`purchase-orders/${orderId}/approve`, tokens.admin)).status).toBe(403);
  });

  it('rejects repeated or inactive materials', async () => {
    const twice = [lines()[0], lines()[0]];
    expect((await post('requisitions', tokens.production, { items: twice })).status).toBe(422);
    await db.material.update({ where: { id: steel }, data: { isActive: false } });
    expect((await post('requisitions', tokens.production, { items: lines() })).status).toBe(422);
  });

  it('lists materials for requesters without cost or stock', async () => {
    const response = await get('material-options', tokens.quality);
    expect(response.status).toBe(200);
    expect(Object.keys(response.body.data[0]).sort()).toEqual([
      'id',
      'materialCode',
      'name',
      'unit',
    ]);
  });
});

describe('purchase orders', () => {
  it('orders an approved requisition once, with matching lines', async () => {
    const draft = await requisition(tokens.production, false);
    expect((await post('purchase-orders', tokens.buyer, orderBody(draft))).status).toBe(409);
    const id = await requisition();
    const short = orderBody(id);
    short.items[0]!.orderedQuantity = '9';
    expect((await post('purchase-orders', tokens.buyer, short)).status).toBe(422);
    const created = await post('purchase-orders', tokens.buyer, orderBody(id));
    expect(created.body.data.totalAmount).toBe('25405');
    expect((await post('purchase-orders', tokens.buyer, orderBody(id))).status).toBe(409);
  });

  it('does not order an inactive material', async () => {
    const id = await requisition();
    await db.material.update({ where: { id: bolt }, data: { isActive: false } });
    expect((await post('purchase-orders', tokens.buyer, orderBody(id))).status).toBe(422);
  });

  it('enforces maker-checker for every role', async () => {
    const created = await post('purchase-orders', tokens.admin, orderBody(await requisition()));
    const id = created.body.data.id as string;
    await post(`purchase-orders/${id}/submit`, tokens.admin);
    expect((await post(`purchase-orders/${id}/approve`, tokens.admin)).status).toBe(403);
    expect((await post(`purchase-orders/${id}/approve`, tokens.buyer)).status).toBe(200);
    expect((await get(`purchase-orders/${id}`, tokens.quality)).status).toBe(403);
  });

  it('cancels a sent order only with a reason and before anything arrives', async () => {
    const order = await sentOrder();
    expect((await post(`purchase-orders/${order.id}/cancel`, tokens.buyer)).status).toBe(422);
    const draft = await receive(order.id, [receiptLine(order.steelLine, 1)]);
    const cancel = () =>
      post(`purchase-orders/${order.id}/cancel`, tokens.buyer, { reason: 'Supplier closed' });
    expect((await cancel()).status).toBe(409);
    await post(`goods-receipts/${draft.body.data.id}/cancel`, tokens.warehouse);
    expect((await cancel()).body.data.status).toBe('CANCELLED');
    expect((await receive(order.id, [receiptLine(order.steelLine, 1)])).status).toBe(409);
  });
});

describe('goods receipts', () => {
  it('adds only accepted stock, once, and completes on physical quantity', async () => {
    const order = await sentOrder();
    const first = await receive(order.id, [receiptLine(order.steelLine, 5, 1)]);
    expect(first.status).toBe(201);
    expect(await stockOf(steel)).toBe(0);
    const id = first.body.data.id as string;

    const [a, b] = await Promise.all([
      post(`goods-receipts/${id}/confirm`, tokens.warehouse),
      post(`goods-receipts/${id}/confirm`, tokens.warehouse),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.data.replayed, b.body.data.replayed].sort()).toEqual([false, true]);
    expect(await stockOf(steel)).toBe(5);
    expect((await get(`purchase-orders/${order.id}`, tokens.buyer)).body.data.status).toBe(
      'PARTIALLY_RECEIVED',
    );
    expect((await post(`goods-receipts/${id}/cancel`, tokens.warehouse)).status).toBe(409);

    // 4 steel remain: the rejected unit counts as physically received.
    const over = await receive(order.id, [receiptLine(order.steelLine, 5)]);
    expect(over.body.error.code).toBe('PURCHASE_ORDER_LIMIT_EXCEEDED');

    const rest = await receive(order.id, [
      receiptLine(order.steelLine, 4),
      receiptLine(order.boltLine, 0, 4),
    ]);
    await post(`goods-receipts/${rest.body.data.id}/confirm`, tokens.warehouse);
    const done = (await get(`purchase-orders/${order.id}`, tokens.buyer)).body.data;
    expect(done.status).toBe('COMPLETED');
    expect(await stockOf(steel)).toBe(9);
    expect(await stockOf(bolt)).toBe(0);
    const ledger = await db.inventoryTransaction.findMany();
    expect(ledger.map((row) => row.transactionType)).toEqual(['GOODS_RECEIPT', 'GOODS_RECEIPT']);
  });

  it('allows one draft per order and only warehouse confirmation', async () => {
    const order = await sentOrder();
    const lines_ = [receiptLine(order.steelLine, 1)];
    const results = await Promise.all([receive(order.id, lines_), receive(order.id, lines_)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const id = results.find((r) => r.status === 201)!.body.data.id as string;
    expect((await post(`goods-receipts/${id}/confirm`, tokens.buyer)).status).toBe(403);
    const wrong = await receive(order.id, [
      { ...receiptLine(order.steelLine, 1), acceptedQuantity: '2' },
    ]);
    expect(wrong.status).toBe(409);
  });

  it('changes nothing when confirmation fails', async () => {
    const order = await sentOrder();
    const draft = await receive(order.id, [
      receiptLine(order.steelLine, 2),
      receiptLine(order.boltLine, 2),
    ]);
    await db.material.update({ where: { id: bolt }, data: { isActive: false } });
    const id = draft.body.data.id as string;
    expect((await post(`goods-receipts/${id}/confirm`, tokens.warehouse)).status).toBe(422);
    expect(await stockOf(steel)).toBe(0);
    expect(await db.inventoryTransaction.count()).toBe(0);
  });

  it('closes a partly received order short without touching stock', async () => {
    const order = await sentOrder();
    const draft = await receive(order.id, [receiptLine(order.steelLine, 3)]);
    await post(`goods-receipts/${draft.body.data.id}/confirm`, tokens.warehouse);
    const close = (token: string, body = { reason: 'Discontinued' }) =>
      post(`purchase-orders/${order.id}/close-short`, token, body);
    expect((await close(tokens.buyer)).status).toBe(403);
    expect((await close(tokens.admin, {} as { reason: string })).status).toBe(422);
    expect((await close(tokens.admin)).body.data.status).toBe('CLOSED_SHORT');
    expect(await stockOf(steel)).toBe(3);
    expect((await receive(order.id, [receiptLine(order.steelLine, 1)])).status).toBe(409);
  });
});
