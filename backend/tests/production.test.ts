import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer, db, newApp, resetDatabase, tokenFor } from './helpers/app.js';

let app: Express;
let manager: string;
let admin: string;
let staff: string;
let ids: {
  product: string;
  bom: string;
  line: string;
  shift: string;
  nightShift: string;
  rm: string;
  wip: string;
  steel: string;
  bolt: string;
  machine: string;
};

beforeEach(async () => {
  await resetDatabase();
  app = newApp();
  manager = await tokenFor(app, 'Production Manager');
  admin = await tokenFor(app, 'Super Admin');
  staff = await tokenFor(app, 'Warehouse Staff');

  const material = (materialCode: string) =>
    db.material.create({
      data: {
        materialCode,
        name: materialCode,
        unit: 'kg',
        unitCost: 1000,
        minimumStock: 0,
        inventoryItem: { create: { itemType: 'RAW_MATERIAL' } },
      },
    });
  const steel = await material('RM-1');
  const bolt = await material('RM-2');
  const product = await db.product.create({
    data: {
      sku: 'P-1',
      name: 'Bracket',
      category: 'Part',
      unit: 'pcs',
      standardCost: 5000,
      inventoryItem: { create: { itemType: 'PRODUCT' } },
    },
  });
  const bom = await db.bomHeader.create({
    data: {
      productId: product.id,
      version: 1,
      items: {
        create: [
          { materialId: steel.id, quantityRequired: 2, wastePercentage: 10 },
          { materialId: bolt.id, quantityRequired: 1, wastePercentage: 0 },
        ],
      },
    },
  });
  const line = await db.productionLine.create({
    data: { lineCode: 'L-1', name: 'Line 1', capacityPerShift: 100 },
  });
  const machine = await db.machine.create({
    data: { machineCode: 'M-1', name: 'Press', productionLineId: line.id },
  });
  const shift = (name: string, start: string, end: string) =>
    db.shift.create({
      data: {
        name,
        startTime: new Date(`1970-01-01T${start}:00Z`),
        endTime: new Date(`1970-01-01T${end}:00Z`),
      },
    });
  const warehouse = (code: string) =>
    db.warehouse.create({ data: { warehouseCode: code, name: code, location: 'Karawang' } });

  ids = {
    product: product.id,
    bom: bom.id,
    line: line.id,
    shift: (await shift('Pagi', '07:00', '15:00')).id,
    nightShift: (await shift('Malam', '23:00', '07:00')).id,
    rm: (await warehouse('WH-RM')).id,
    wip: (await warehouse('WH-WIP')).id,
    steel: steel.id,
    bolt: bolt.id,
    machine: machine.id,
  };
});
afterAll(() => db.$disconnect());

const url = (path: string) => `/api/v1/production/${path}`;
const get = (path: string, token = manager) => request(app).get(url(path)).set(bearer(token));
const post = (path: string, body?: object, token = manager) =>
  request(app).post(url(path)).set(bearer(token)).send(body);
const patch = (path: string, body: object, token = manager) =>
  request(app).patch(url(path)).set(bearer(token)).send(body);
const put = (path: string, body: object, token = manager) =>
  request(app).put(url(path)).set(bearer(token)).send(body);

async function stock(materialId: string, quantity: string, warehouseId = ids.rm) {
  const item = await db.inventoryItem.findUniqueOrThrow({ where: { materialId } });
  const response = await request(app)
    .post('/api/v1/inventory/stock-in')
    .set(bearer(admin))
    .send({ itemId: item.id, warehouseId, quantity, idempotencyKey: randomUUID() });
  expect(response.status).toBe(201);
}

async function balance(where: object, warehouseId: string, status = 'AVAILABLE') {
  const found = await db.inventoryBalance.findFirst({
    where: { item: where, warehouseId, status: status as 'AVAILABLE' },
  });
  return [Number(found?.quantityOnHand ?? 0), Number(found?.quantityReserved ?? 0)];
}

/** 07:00–15:00 WIB on the given day. */
const dayShift = (day: string) => ({
  productionLineId: ids.line,
  shiftId: ids.shift,
  workDate: day,
  plannedStartAt: `${day}T07:00:00+07:00`,
  plannedEndAt: `${day}T15:00:00+07:00`,
});

async function schedule(body: object, confirm = true) {
  const created = await post('line-schedules', body);
  expect(created.status).toBe(201);
  const id = created.body.data.id as string;
  if (confirm) {
    expect((await patch(`line-schedules/${id}`, { status: 'CONFIRMED' })).status).toBe(200);
  }
  return id;
}

const orderBody = (targetQuantity = '10') => ({
  productId: ids.product,
  bomId: ids.bom,
  productionLineId: ids.line,
  outputWarehouseId: ids.wip,
  targetQuantity,
  plannedStartDate: '2027-01-04',
  plannedEndDate: '2027-01-05',
  priority: 'HIGH',
});

async function order(target = '10') {
  const created = await post('orders', orderBody(target));
  expect(created.status).toBe(201);
  return created.body.data.id as string;
}

const allocate = (orderId: string, ...pairs: [string, string][]) =>
  put(`orders/${orderId}/schedule-allocations`, {
    allocations: pairs.map(([productionLineScheduleId, plannedQuantity]) => ({
      productionLineScheduleId,
      plannedQuantity,
    })),
  });

async function planned(target = '10', day = '2027-01-04') {
  const scheduleId = await schedule(dayShift(day));
  const orderId = await order(target);
  expect((await allocate(orderId, [scheduleId, target])).status).toBe(200);
  const response = await post(`orders/${orderId}/plan`);
  expect(response.body.message).toBe('Production order updated');
  return { orderId, scheduleId };
}

async function running(target = '10') {
  await stock(ids.steel, '100');
  await stock(ids.bolt, '100');
  const result = await planned(target);
  expect((await post(`orders/${result.orderId}/start`)).status).toBe(200);
  return result;
}

const output = (
  orderId: string,
  scheduleId: string,
  producedQuantity: string,
  extra: object = {},
) =>
  post(`orders/${orderId}/results`, {
    productionLineScheduleId: scheduleId,
    producedQuantity,
    idempotencyKey: randomUUID(),
    ...extra,
  });

const consume = (orderId: string, quantity: string, extra: object = {}) =>
  post(`orders/${orderId}/material-consumptions`, {
    materialId: ids.steel,
    warehouseId: ids.rm,
    quantity,
    idempotencyKey: randomUUID(),
    ...extra,
  });

describe('production orders', () => {
  it('creates, edits and cancels a draft, and checks its references', async () => {
    const id = await order();
    const edited = await patch(`orders/${id}`, { targetQuantity: '12', priority: 'URGENT' });
    expect(edited.body.data).toMatchObject({
      orderNumber: expect.stringMatching(/^MO-\d{6}$/),
      targetQuantity: '12',
      priority: 'URGENT',
    });
    // Waste is added on top: 12 × 2 × 1.1.
    const detail = await get(`orders/${id}`);
    expect(detail.body.data.requirements[0]).toMatchObject({ required: '26.4', available: '0' });

    const other = await db.product.create({
      data: { sku: 'P-2', name: 'Lain', category: 'Part', unit: 'pcs', standardCost: 1 },
    });
    const wrongBom = await post('orders', { ...orderBody(), productId: other.id });
    expect(wrongBom.status).toBe(422);
    const backwards = await post('orders', { ...orderBody(), plannedEndDate: '2027-01-01' });
    expect(backwards.status).toBe(422);

    expect((await post(`orders/${id}/cancel`)).body.data.status).toBe('CANCELLED');
    expect((await post(`orders/${id}/plan`)).status).toBe(409);
    expect((await patch(`orders/${id}`, { priority: 'LOW' })).status).toBe(409);
    const list = await get('orders?status=CANCELLED&search=brack');
    expect(list.body.data).toHaveLength(1);
  });

  it('freezes a BOM once an order uses it', async () => {
    await order();
    const response = await request(app)
      .patch(`/api/v1/production/boms/${ids.bom}`)
      .set(bearer(manager))
      .send({ items: [{ materialId: ids.steel, quantityRequired: '1', wastePercentage: '0' }] });
    expect(response.status).toBe(409);
  });

  it('enforces permissions', async () => {
    const id = await order();
    expect((await post('orders', orderBody(), staff)).status).toBe(403);
    expect((await post(`orders/${id}/plan`, undefined, staff)).status).toBe(403);
    expect((await post(`orders/${id}/cancel`, undefined, staff)).status).toBe(403);
    expect((await get('orders', staff)).status).toBe(403);
  });

  it('refuses skipped states', async () => {
    const id = await order();
    for (const action of ['start', 'complete']) {
      expect((await post(`orders/${id}/${action}`)).status).toBe(409);
    }
  });
});

describe('line schedules', () => {
  it('rejects overlaps across shifts, including over midnight', async () => {
    const night = {
      productionLineId: ids.line,
      shiftId: ids.nightShift,
      workDate: '2027-01-03',
      plannedStartAt: '2027-01-03T23:00:00+07:00',
      plannedEndAt: '2027-01-04T08:00:00+07:00',
    };
    await schedule(night);
    const morning = await schedule(dayShift('2027-01-04'), false);
    const clash = await patch(`line-schedules/${morning}`, { status: 'CONFIRMED' });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('PRODUCTION_ORDER_CONFLICT');
    // Touching is not overlapping.
    const moved = await patch(`line-schedules/${morning}`, {
      plannedStartAt: '2027-01-04T08:00:00+07:00',
      status: 'CONFIRMED',
    });
    expect(moved.status).toBe(200);
  });

  it('lets only one of two overlapping confirmations through at once', async () => {
    const first = await schedule(dayShift('2027-01-04'), false);
    const second = await schedule(
      {
        ...dayShift('2027-01-04'),
        shiftId: ids.nightShift,
        plannedStartAt: '2027-01-04T14:00:00+07:00',
        plannedEndAt: '2027-01-04T22:00:00+07:00',
      },
      false,
    );
    const results = await Promise.all(
      [first, second].map((id) => patch(`line-schedules/${id}`, { status: 'CONFIRMED' })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('keeps one slot per line, shift and date, and stops inside the schedule', async () => {
    const id = await schedule(dayShift('2027-01-04'));
    expect((await post('line-schedules', dayShift('2027-01-04'))).status).toBe(409);
    expect(
      (await post('line-schedules', { ...dayShift('2027-01-05'), workDate: '2027-01-06' })).status,
    ).toBe(422);

    const stop = (from: string, to: string) => ({
      startAt: `2027-01-04T${from}:00+07:00`,
      endAt: `2027-01-04T${to}:00+07:00`,
      reason: 'Istirahat',
    });
    const path = `line-schedules/${id}/exclusions`;
    expect((await put(path, { exclusions: [stop('06:00', '08:00')] })).status).toBe(422);
    expect(
      (await put(path, { exclusions: [stop('12:00', '13:00'), stop('12:30', '14:00')] })).status,
    ).toBe(422);
    expect((await put(path, { exclusions: [stop('12:00', '13:00')] })).status).toBe(200);
    expect((await get(path)).body.data).toHaveLength(1);
    // The schedule cannot shrink around its own stops.
    const shrunk = await patch(`line-schedules/${id}`, {
      plannedEndAt: '2027-01-04T12:30:00+07:00',
    });
    expect(shrunk.status).toBe(422);
  });
});

describe('planning', () => {
  it('requires confirmed schedules whose quantities add up to the target', async () => {
    await stock(ids.steel, '100');
    await stock(ids.bolt, '100');
    const draft = await schedule(dayShift('2027-01-04'), false);
    const id = await order('10');
    expect((await post(`orders/${id}/plan`)).status).toBe(422);
    expect((await allocate(id, [draft, '10'])).status).toBe(200);
    expect((await post(`orders/${id}/plan`)).status).toBe(409);
    await patch(`line-schedules/${draft}`, { status: 'CONFIRMED' });
    await allocate(id, [draft, '9']);
    expect((await post(`orders/${id}/plan`)).status).toBe(422);
    await allocate(id, [draft, '10']);
    expect((await post(`orders/${id}/plan`)).body.data.status).toBe('PLANNED');
    // A planned order stays consistent when reallocated.
    expect((await allocate(id, [draft, '4'])).status).toBe(422);
    // Its schedule cannot be cancelled from under it.
    expect((await patch(`line-schedules/${draft}`, { status: 'CANCELLED' })).status).toBe(409);
  });

  it('never overfills a schedule, even with concurrent planning', async () => {
    await stock(ids.steel, '1000');
    await stock(ids.bolt, '1000');
    const slot = await schedule(dayShift('2027-01-04'));
    const orders = [await order('60'), await order('60')];
    for (const id of orders) await allocate(id, [slot, '60']);
    const results = await Promise.all(orders.map((id) => post(`orders/${id}/plan`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe(
      'PRODUCTION_ORDER_CONFLICT',
    );
  });

  it('reserves from the output warehouse first and reports every shortage', async () => {
    await stock(ids.steel, '5');
    const slot = await schedule(dayShift('2027-01-04'));
    const id = await order('10');
    await allocate(id, [slot, '10']);
    const short = await post(`orders/${id}/plan`);
    expect(short.status).toBe(409);
    expect(short.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(short.body.error.details).toHaveLength(2);
    expect(await balance({ materialId: ids.steel }, ids.rm)).toEqual([5, 0]);

    await stock(ids.steel, '10', ids.wip);
    await stock(ids.steel, '20');
    await stock(ids.bolt, '10');
    expect((await post(`orders/${id}/plan`)).status).toBe(200);
    expect(await balance({ materialId: ids.steel }, ids.wip)).toEqual([10, 10]);
    expect(await balance({ materialId: ids.steel }, ids.rm)).toEqual([25, 12]);

    expect((await post(`orders/${id}/cancel`)).status).toBe(200);
    expect(await balance({ materialId: ids.steel }, ids.rm)).toEqual([25, 0]);
    expect(await balance({ materialId: ids.steel }, ids.wip)).toEqual([10, 0]);
  });

  it('never promises the same stock to two orders', async () => {
    await stock(ids.steel, '22');
    await stock(ids.bolt, '100');
    const orders = [];
    for (const day of ['2027-01-04', '2027-01-05']) {
      const slot = await schedule(dayShift(day));
      const id = await order('10');
      await allocate(id, [slot, '10']);
      orders.push(id);
    }
    const results = await Promise.all(orders.map((id) => post(`orders/${id}/plan`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await balance({ materialId: ids.steel }, ids.rm)).toEqual([22, 22]);
  });

  it('does not start while a machine on the line is down', async () => {
    await stock(ids.steel, '100');
    await stock(ids.bolt, '100');
    const { orderId } = await planned();
    await db.machine.update({ where: { id: ids.machine }, data: { status: 'BREAKDOWN' } });
    expect((await post(`orders/${orderId}/start`)).status).toBe(409);
    await db.machine.update({ where: { id: ids.machine }, data: { status: 'IDLE' } });
    expect((await post(`orders/${orderId}/start`)).body.data.status).toBe('IN_PROGRESS');
  });
});

describe('execution', () => {
  it('stages output as work in progress without releasing it', async () => {
    const { orderId, scheduleId } = await running();
    const key = randomUUID();
    const first = await output(orderId, scheduleId, '4', { idempotencyKey: key });
    expect(first.status).toBe(201);
    const replay = await output(orderId, scheduleId, '4', { idempotencyKey: key });
    expect(replay.status).toBe(200);
    expect(replay.body.data.id).toBe(first.body.data.id);
    expect((await output(orderId, scheduleId, '5', { idempotencyKey: key })).status).toBe(409);

    const batchId = first.body.data.batch.id as string;
    expect((await output(orderId, scheduleId, '6', { batchId })).status).toBe(201);
    expect((await output(orderId, scheduleId, '0.5')).status).toBe(422);
    expect((await output(orderId, randomUUID(), '1')).status).toBe(422);

    const product = { productId: ids.product };
    expect(await balance(product, ids.wip, 'WORK_IN_PROGRESS')).toEqual([10, 0]);
    expect(await balance(product, ids.wip)).toEqual([0, 0]);
    const batch = await get(`batches/${batchId}`);
    expect(batch.body.data).toMatchObject({ quantityProduced: '10' });
    expect(batch.body.data.results).toHaveLength(2);
    const ledger = await db.inventoryTransaction.findMany({
      where: { transactionType: 'PRODUCTION_OUTPUT' },
    });
    expect(ledger.map((t) => t.referenceType)).toEqual(['PRODUCTION_RESULT', 'PRODUCTION_RESULT']);

    expect((await post(`orders/${orderId}/complete`)).body.data.status).toBe('COMPLETED');
    expect(await balance(product, ids.wip)).toEqual([0, 0]);
    expect((await output(orderId, scheduleId, '1')).status).toBe(409);
  });

  it('does not treat another request with the same key as a retry', async () => {
    const { orderId, scheduleId } = await running();
    const idempotencyKey = randomUUID();
    expect((await output(orderId, scheduleId, '4', { idempotencyKey })).status).toBe(201);
    const noted = await output(orderId, scheduleId, '4', { idempotencyKey, notes: 'Lain' });
    expect(noted.status).toBe(409);
    const someoneElse = await post(
      `orders/${orderId}/results`,
      { productionLineScheduleId: scheduleId, producedQuantity: '4', idempotencyKey },
      admin,
    );
    expect(someoneElse.status).toBe(409);
    expect((await output(orderId, scheduleId, '1', { idempotencyKey: 'x' })).status).toBe(422);
    const old = await output(orderId, scheduleId, '1', { productionDate: '2001-01-01' });
    expect(old.status).toBe(422);
  });

  it('keeps consumption, reservation and ledger in step', async () => {
    const { orderId } = await running();
    const key = randomUUID();
    expect((await consume(orderId, '12', { idempotencyKey: key })).status).toBe(201);
    expect((await consume(orderId, '12', { idempotencyKey: key })).status).toBe(200);
    expect((await consume(orderId, '11', { idempotencyKey: key })).status).toBe(409);
    expect(await balance({ materialId: ids.steel }, ids.rm)).toEqual([88, 10]);
    // 22 were reserved, 12 are used.
    expect((await consume(orderId, '10.0001')).status).toBe(409);
    expect((await consume(orderId, '1', { warehouseId: ids.wip })).status).toBe(409);

    await post(`orders/${orderId}/complete`);
    expect(await balance({ materialId: ids.steel }, ids.rm)).toEqual([88, 0]);
    expect(await balance({ materialId: ids.bolt }, ids.rm)).toEqual([100, 0]);
    const detail = await get(`orders/${orderId}`);
    expect(detail.body.data.consumptions).toHaveLength(1);
    const reservation = detail.body.data.reservations.find(
      (r: { item: { materialId: string } }) => r.item.materialId === ids.steel,
    );
    expect(reservation).toMatchObject({
      reservedQuantity: '22',
      consumedQuantity: '12',
      releasedQuantity: '10',
    });
    const consumed = await db.materialConsumption.findFirstOrThrow({
      include: { inventoryTransaction: true },
    });
    expect(consumed.inventoryTransaction).toMatchObject({
      transactionType: 'PRODUCTION_CONSUMPTION',
      referenceId: consumed.id,
    });
  });

  it('records nothing before the order starts', async () => {
    await stock(ids.steel, '100');
    await stock(ids.bolt, '100');
    const { orderId, scheduleId } = await planned();
    expect((await output(orderId, scheduleId, '1')).status).toBe(409);
    expect((await consume(orderId, '1')).status).toBe(409);
  });

  it('locks the schedule of a running order', async () => {
    const { scheduleId } = await running();
    const moved = await patch(`line-schedules/${scheduleId}`, {
      plannedEndAt: '2027-01-04T16:00:00+07:00',
    });
    expect(moved.status).toBe(409);
    expect((await put(`line-schedules/${scheduleId}/exclusions`, { exclusions: [] })).status).toBe(
      409,
    );
  });

  it('lists shifts for planners', async () => {
    const response = await get('shift-options');
    expect(response.body.data[0]).toMatchObject({ name: 'Pagi', startTime: '07:00' });
  });
});
