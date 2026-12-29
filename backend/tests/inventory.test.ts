import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  consumeReservation,
  releaseReservation,
  releaseReservations,
  reserveStock,
  reserveStocks,
} from '../src/modules/inventory/reservation.service.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { mapBusy } from '../src/modules/inventory/ledger.js';
import { DEFAULT_ROLES } from '../src/shared/constants/permissions.js';
import { bearer, db, newApp, resetDatabase, tokenFor } from './helpers/app.js';

let app: Express;
let admin: string;
let item: string;
let north: string;
let south: string;

beforeEach(async () => {
  await resetDatabase();
  app = newApp();
  admin = await tokenFor(app, 'Super Admin');
  const material = await db.material.create({
    data: {
      materialCode: 'RM-1',
      name: 'Steel',
      unit: 'kg',
      unitCost: '1000',
      minimumStock: '50',
      inventoryItem: { create: { itemType: 'RAW_MATERIAL' } },
    },
    include: { inventoryItem: true },
  });
  item = material.inventoryItem!.id;
  const warehouse = (code: string) =>
    db.warehouse.create({ data: { warehouseCode: code, name: code, location: 'Karawang' } });
  north = (await warehouse('WH-N')).id;
  south = (await warehouse('WH-S')).id;
});
afterAll(() => db.$disconnect());

const get = (path: string, token = admin) =>
  request(app).get(`/api/v1/inventory/${path}`).set(bearer(token));
const post = (path: string, body: object, token = admin) =>
  request(app)
    .post(`/api/v1/inventory/${path}`)
    .set(bearer(token))
    .send({ idempotencyKey: randomUUID(), ...body });

const stockIn = async (quantity: string, warehouseId = north) => {
  const response = await post('stock-in', { itemId: item, warehouseId, quantity });
  expect(response.status).toBe(201);
};

async function onHand(warehouseId = north, status = 'AVAILABLE') {
  const balance = await db.inventoryBalance.findFirst({
    where: { inventoryItemId: item, warehouseId, status: status as 'AVAILABLE' },
  });
  return [Number(balance?.quantityOnHand ?? 0), Number(balance?.quantityReserved ?? 0)];
}

/** The balance projection must always equal what the ledger adds up to. */
async function expectLedgerReconciled() {
  const rows = await db.inventoryTransaction.findMany();
  const totals = new Map<string, number>();
  for (const row of rows) {
    const add = (status: string, value: number) => {
      const key = `${row.warehouseId}|${status}`;
      totals.set(key, (totals.get(key) ?? 0) + value);
    };
    if (row.fromStatus) add(row.fromStatus, -Number(row.quantity));
    if (row.toStatus) add(row.toStatus, Number(row.quantity));
  }
  for (const balance of await db.inventoryBalance.findMany()) {
    expect(Number(balance.quantityOnHand)).toBeCloseTo(
      totals.get(`${balance.warehouseId}|${balance.status}`) ?? 0,
      4,
    );
  }
}

describe('stock operations', () => {
  it('adds and issues AVAILABLE stock with a ledger entry each', async () => {
    await stockIn('10.5');
    const out = await post('stock-out', { itemId: item, warehouseId: north, quantity: '0.5' });
    expect(out.status).toBe(201);
    expect(out.body.data.transactions[0]).toMatchObject({
      transactionType: 'STOCK_OUT',
      fromStatus: 'AVAILABLE',
      toStatus: null,
    });
    expect(await onHand()).toEqual([10, 0]);
    await expectLedgerReconciled();
  });

  it('never lets stock go negative, and leaves no trace of the refusal', async () => {
    await stockIn('5');
    const response = await post('stock-out', { itemId: item, warehouseId: north, quantity: '6' });
    expect(response.status).toBe(409);
    expect(response.body.error).toEqual({
      code: 'INSUFFICIENT_STOCK',
      details: { required: '6', available: '5' },
    });
    expect(await onHand()).toEqual([5, 0]);
    await expect(db.inventoryTransaction.count()).resolves.toBe(1);
  });

  it('holds under concurrent issues', async () => {
    await stockIn('10');
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        post('stock-out', { itemId: item, warehouseId: north, quantity: '3' }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 201, 409, 409, 409]);
    expect(await onHand()).toEqual([1, 0]);
    await expectLedgerReconciled();
  });

  it('moves stock between warehouses as a matched pair', async () => {
    await stockIn('10');
    const response = await post('transfers', {
      itemId: item,
      fromWarehouseId: north,
      toWarehouseId: south,
      status: 'AVAILABLE',
      quantity: '4',
    });
    expect(response.status).toBe(201);
    const [out, into] = response.body.data.transactions;
    expect(out).toMatchObject({ transactionType: 'TRANSFER_OUT', warehouseId: north });
    expect(into).toMatchObject({ transactionType: 'TRANSFER_IN', warehouseId: south });
    expect(into.transferGroupId).toBe(out.transferGroupId);
    expect(await onHand(north)).toEqual([6, 0]);
    expect(await onHand(south)).toEqual([4, 0]);
    await expectLedgerReconciled();
  });

  it('survives opposite transfers running at once', async () => {
    await stockIn('10', north);
    await stockIn('10', south);
    const move = (fromWarehouseId: string, toWarehouseId: string) =>
      post('transfers', {
        itemId: item,
        fromWarehouseId,
        toWarehouseId,
        status: 'AVAILABLE',
        quantity: '1',
      });
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => (i % 2 ? move(north, south) : move(south, north))),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(await onHand(north)).toEqual([10, 0]);
    await expectLedgerReconciled();
  });

  it('reclassifies without changing the physical total, and blocks issuing other statuses', async () => {
    await stockIn('10');
    const moved = await post('reclassifications', {
      itemId: item,
      warehouseId: north,
      quantity: '10',
      fromStatus: 'AVAILABLE',
      toStatus: 'QUARANTINED',
      reason: 'Damaged packaging',
    });
    expect(moved.status).toBe(201);
    expect(await onHand(north, 'QUARANTINED')).toEqual([10, 0]);
    const issue = await post('stock-out', { itemId: item, warehouseId: north, quantity: '1' });
    expect(issue.status).toBe(409);
    const over = await post('reclassifications', {
      itemId: item,
      warehouseId: north,
      quantity: '11',
      fromStatus: 'QUARANTINED',
      toStatus: 'AVAILABLE',
      reason: 'Released',
    });
    expect(over.status).toBe(409);
    await expectLedgerReconciled();
  });

  it('adjusts in and out only with a reason', async () => {
    const body = { itemId: item, warehouseId: north, status: 'AVAILABLE', quantity: '3' };
    expect((await post('adjustments', { ...body, direction: 'IN' })).status).toBe(400);
    expect((await post('adjustments', { ...body, direction: 'IN', reason: 'Count' })).status).toBe(
      201,
    );
    expect((await post('adjustments', { ...body, direction: 'OUT', reason: 'Count' })).status).toBe(
      201,
    );
    expect(await onHand()).toEqual([0, 0]);
  });

  it('applies a retried request once and refuses a reused key', async () => {
    const body = { itemId: item, warehouseId: north, quantity: '2', idempotencyKey: randomUUID() };
    const results = await Promise.all([1, 2, 3].map(() => post('stock-in', body)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(await onHand()).toEqual([2, 0]);

    const reused = await post('stock-in', { ...body, quantity: '3' });
    expect(reused.status).toBe(409);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await post('stock-out', body)).status).toBe(409);
  });

  it('refuses new stock for inactive records but lets existing stock leave', async () => {
    await stockIn('5');
    await db.material.updateMany({ data: { isActive: false } });
    const body = { itemId: item, warehouseId: north, quantity: '1' };
    expect((await post('stock-in', body)).status).toBe(422);
    expect((await post('stock-out', body)).status).toBe(201);
    await db.warehouse.update({ where: { id: south }, data: { isActive: false } });
    const transfer = await post('transfers', {
      itemId: item,
      fromWarehouseId: north,
      toWarehouseId: south,
      status: 'AVAILABLE',
      quantity: '1',
    });
    expect(transfer.status).toBe(422);
  });

  it.each(['0', '-1', '1.00001', 'abc', '1e3'])('rejects the quantity %s', async (quantity) => {
    const response = await post('stock-in', { itemId: item, warehouseId: north, quantity });
    expect(response.status).toBe(400);
  });

  it('keeps the ledger append-only in the database itself', async () => {
    await stockIn('1');
    await expect(db.inventoryTransaction.updateMany({ data: { notes: 'x' } })).rejects.toThrow(
      /append-only/,
    );
    await expect(db.inventoryTransaction.deleteMany()).rejects.toThrow(/append-only/);
  });

  it('keeps balances sane in the database itself', async () => {
    await stockIn('1');
    await expect(
      db.inventoryBalance.updateMany({ data: { quantityReserved: 2 } }),
    ).rejects.toThrow();
  });
});

describe('reservations', () => {
  async function actor() {
    const user = await db.user.findFirstOrThrow();
    return { userId: user.id, req: { ip: '127.0.0.1' } };
  }
  async function newOrder() {
    const product = await db.product.upsert({
      where: { sku: 'P-1' },
      create: { sku: 'P-1', name: 'Bracket', category: 'Part', unit: 'pcs', standardCost: 1 },
      update: {},
    });
    const bom = await db.bomHeader.upsert({
      where: { productId_version: { productId: product.id, version: 1 } },
      create: { productId: product.id, version: 1 },
      update: {},
    });
    const line = await db.productionLine.upsert({
      where: { lineCode: 'L-1' },
      create: { lineCode: 'L-1', name: 'Line 1', capacityPerShift: 100 },
      update: {},
    });
    const order = await db.productionOrder.create({
      data: {
        orderNumber: randomUUID(),
        productId: product.id,
        bomId: bom.id,
        productionLineId: line.id,
        outputWarehouseId: north,
        targetQuantity: 1,
        plannedStartDate: new Date('2027-01-04'),
        plannedEndDate: new Date('2027-01-04'),
        createdById: (await actor()).userId,
      },
    });
    return order.id;
  }
  const reserve = async (quantity: string) => {
    const by = await actor();
    const productionOrderId = await newOrder();
    return db.$transaction((tx) =>
      reserveStock(tx, by, { itemId: item, warehouseId: north, productionOrderId, quantity }),
    );
  };

  async function expectReservationsReconciled() {
    const open = await db.inventoryReservation.findMany();
    const outstanding = open.reduce(
      (sum, r) =>
        sum + Number(r.reservedQuantity) - Number(r.consumedQuantity) - Number(r.releasedQuantity),
      0,
    );
    expect((await onHand())[1]).toBeCloseTo(outstanding, 4);
  }

  it('reserves, consumes partly, releases the rest and stays reconciled', async () => {
    await stockIn('10');
    const by = await actor();
    const { id } = await reserve('6');
    expect(await onHand()).toEqual([10, 6]);

    const consume = {
      reservationId: id,
      quantity: '2',
      idempotencyKey: randomUUID(),
      referenceId: randomUUID(),
    };
    await db.$transaction((tx) => consumeReservation(tx, by, consume));
    const again = await db.$transaction((tx) => consumeReservation(tx, by, consume));
    expect(again.replayed).toBe(true);
    expect(await onHand()).toEqual([8, 4]);
    await expectReservationsReconciled();

    const released = await db.$transaction((tx) =>
      releaseReservation(tx, by, { reservationId: id }),
    );
    expect(released.status).toBe('RELEASED');
    expect(await onHand()).toEqual([8, 0]);
    await expectReservationsReconciled();
    await expectLedgerReconciled();
    await expect(
      db.$transaction((tx) => releaseReservation(tx, by, { reservationId: id })),
    ).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
  });

  it('cannot reserve the same stock twice under concurrency', async () => {
    await stockIn('10');
    const results = await Promise.allSettled(['6', '6', '6'].map((q) => reserve(q)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await onHand()).toEqual([10, 6]);
  });

  it('protects reserved units from issue, transfer and reclassification', async () => {
    await stockIn('10');
    await reserve('8');
    const body = { itemId: item, warehouseId: north, quantity: '3' };
    expect((await post('stock-out', body)).status).toBe(409);
    const reclass = await post('reclassifications', {
      ...body,
      fromStatus: 'AVAILABLE',
      toStatus: 'QC_HOLD',
      reason: 'x',
    });
    expect(reclass.status).toBe(409);
    const transfer = await post('transfers', {
      itemId: item,
      fromWarehouseId: north,
      toWarehouseId: south,
      status: 'AVAILABLE',
      quantity: '3',
    });
    expect(transfer.status).toBe(409);

    const listed = await get('balances');
    expect(listed.body.data[0]).toMatchObject({
      quantityOnHand: '10',
      quantityReserved: '8',
      quantityAvailable: '2',
    });
    const reservations = await get('reservations?status=ACTIVE');
    expect(reservations.body.data[0]).toMatchObject({ outstandingQuantity: '8' });
  });

  it('does not mistake another reservation for a replay', async () => {
    await stockIn('10');
    const by = await actor();
    const other = await db.material.create({
      data: {
        materialCode: 'RM-2',
        name: 'Rubber',
        unit: 'kg',
        unitCost: 1,
        minimumStock: 0,
        inventoryItem: { create: { itemType: 'RAW_MATERIAL' } },
      },
      include: { inventoryItem: true },
    });
    const otherItem = other.inventoryItem!.id;
    await post('stock-in', { itemId: otherItem, warehouseId: north, quantity: '10' });
    const order = await newOrder();
    const [first, second] = await db.$transaction((tx) =>
      reserveStocks(
        tx,
        by,
        [item, otherItem].map((itemId) => ({
          itemId,
          warehouseId: north,
          productionOrderId: order,
          quantity: '4',
        })),
      ),
    );
    const request = { quantity: '1', idempotencyKey: randomUUID(), referenceId: randomUUID() };
    await db.$transaction((tx) =>
      consumeReservation(tx, by, { ...request, reservationId: first!.id }),
    );
    await expect(
      db.$transaction((tx) =>
        consumeReservation(tx, by, { ...request, reservationId: second!.id }),
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('does not deadlock when materials are named in opposite orders', async () => {
    await stockIn('10');
    await stockIn('10', south);
    const by = await actor();
    // Orders are made up front: only the reservations are meant to race.
    const orders: string[] = [];
    for (let i = 0; i < 6; i++) orders.push(await newOrder());
    const attempt = (warehouses: string[], order: string) => {
      return db.$transaction(async (tx) => {
        const lines = warehouses.map((warehouseId) => ({
          itemId: item,
          warehouseId,
          productionOrderId: order,
          quantity: '1',
        }));
        const made = await reserveStocks(tx, by, lines);
        await releaseReservations(
          tx,
          by,
          made.map((r) => r.id),
        );
      });
    };
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) =>
        attempt(i % 2 ? [north, south] : [south, north], orders[i]!),
      ),
    );
    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
  });

  it('refuses to consume more than was reserved', async () => {
    await stockIn('10');
    const by = await actor();
    const { id } = await reserve('2');
    await expect(
      db.$transaction((tx) =>
        consumeReservation(tx, by, {
          reservationId: id,
          quantity: '3',
          idempotencyKey: randomUUID(),
          referenceId: randomUUID(),
        }),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
  });
});

describe('inventory views', () => {
  it('reports value, low stock and filtered history', async () => {
    await stockIn('10');
    const summary = await get('summary');
    expect(summary.body.data).toMatchObject({
      currency: 'IDR',
      inventoryValue: '10000',
      availableValue: '10000',
      lowStockCount: 1,
    });
    const low = await get('items?lowStock=true&search=rm');
    expect(low.body.data[0]).toMatchObject({ code: 'RM-1', quantityAvailable: '10' });
    expect((await get('items?search=%25')).body.meta.totalRecords).toBe(0);
    const history = await get('transactions?type=STOCK_IN&dateFrom=2020-01-01');
    expect(history.body.meta.totalRecords).toBe(1);
    expect(history.body.data[0]).toMatchObject({ item: { code: 'RM-1' }, quantity: '10' });
    expect((await get('transactions?dateTo=2020-01-01')).body.meta.totalRecords).toBe(0);
  });
});

describe('contention', () => {
  it('turns timeouts and deadlocks into a retryable conflict', () => {
    const error = (code: string) =>
      new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: '7' });
    for (const code of ['P2028', 'P2034']) {
      expect(() => mapBusy(error(code))).toThrow(
        expect.objectContaining({ status: 409, code: 'INVENTORY_STATUS_CONFLICT' }),
      );
    }
    expect(() => mapBusy(error('P2002'))).toThrow(expect.objectContaining({ code: 'P2002' }));
  });
});

describe('inventory permissions', () => {
  const OPERATIONS = {
    'stock-in': 'inventory.stock_in',
    'stock-out': 'inventory.stock_out',
    adjustments: 'inventory.adjust',
    transfers: 'inventory.transfer',
    reclassifications: 'inventory.reclassify',
  };

  it.each(DEFAULT_ROLES.map((role) => role.name))('applies to %s', async (name) => {
    const role = DEFAULT_ROLES.find((candidate) => candidate.name === name)!;
    const has = (key: string) => (role.permissions as readonly string[]).includes(key);
    const token = name === 'Super Admin' ? admin : await tokenFor(app, name);
    for (const path of ['summary', 'items', 'balances', 'transactions', 'reservations']) {
      expect((await get(path, token)).status, path).toBe(has('inventory.read') ? 200 : 403);
    }
    for (const [path, permission] of Object.entries(OPERATIONS)) {
      // An empty body is rejected by validation only after the permission check.
      expect((await post(path, {}, token)).status, path).toBe(has(permission) ? 400 : 403);
    }
  });
});
