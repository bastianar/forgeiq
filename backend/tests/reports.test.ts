import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { length, subtract, union } from '../src/modules/reports/intervals.js';
import { bearer, createTestUser, db, login, newApp, resetDatabase } from './helpers/app.js';

let app: Express;
let admin: string;
let userId: string;
let employeeId: string;
let ids: { line: string; shift: string; warehouse: string; machines: string[] };

const at = (time: string, day = '2026-03-02') => new Date(`${day}T${time}:00+07:00`);
const date = (day: string) => new Date(`${day}T00:00:00.000Z`);
const RANGE = 'from=2026-03-02&to=2026-03-02';

const token = async (role: string) =>
  (await login(app, (await createTestUser(role)).email)).accessToken;
const get = (path: string, as = admin) => request(app).get(`/api/v1/${path}`).set(bearer(as));

beforeEach(async () => {
  await resetDatabase();
  app = newApp();
  admin = await token('Super Admin');
  userId = (await db.user.findFirstOrThrow()).id;
  const department = await db.department.create({ data: { name: 'Production' } });
  employeeId = (
    await db.employee.create({
      data: {
        employeeNumber: 'E-1',
        fullName: 'Operator',
        departmentId: department.id,
        position: 'Operator',
        hireDate: date('2024-01-01'),
      },
    })
  ).id;
  const line = await db.productionLine.create({
    data: { lineCode: 'L-1', name: 'Line 1', capacityPerShift: 1000 },
  });
  const shift = await db.shift.create({
    data: {
      name: 'Day',
      startTime: new Date('1970-01-01T07:00:00Z'),
      endTime: new Date('1970-01-01T15:00:00Z'),
    },
  });
  const warehouse = await db.warehouse.create({
    data: { warehouseCode: 'WH', name: 'Warehouse', location: 'Karawang' },
  });
  const machines = await Promise.all(
    ['M-1', 'M-2'].map((machineCode) =>
      db.machine.create({ data: { machineCode, name: machineCode, productionLineId: line.id } }),
    ),
  );
  ids = {
    line: line.id,
    shift: shift.id,
    warehouse: warehouse.id,
    machines: machines.map((m) => m.id),
  };
});
afterAll(() => db.$disconnect());

/** A confirmed 07:00–15:00 shift, 480 minutes. */
function schedule(day = '2026-03-02') {
  return db.productionLineSchedule.create({
    data: {
      productionLineId: ids.line,
      shiftId: ids.shift,
      workDate: date(day),
      plannedStartAt: at('07:00', day),
      plannedEndAt: at('15:00', day),
      status: 'CONFIRMED',
      createdById: userId,
    },
  });
}

/** An order on that shift with its output, and the QC decision on part or all of it. */
async function output(
  scheduleId: string,
  options: {
    cycle: number | null;
    planned: number;
    produced: number;
    passed?: number;
    failed?: number;
  },
) {
  const key = randomUUID().slice(0, 8);
  const product = await db.product.create({
    data: {
      sku: `P-${key}`,
      name: `Part ${key}`,
      category: 'Part',
      unit: 'pcs',
      standardCost: 1000,
      idealCycleTimeSeconds: options.cycle,
      inventoryItem: { create: { itemType: 'PRODUCT' } },
    },
    include: { inventoryItem: true },
  });
  const itemId = product.inventoryItem!.id;
  const bom = await db.bomHeader.create({ data: { productId: product.id, version: 1 } });
  const order = await db.productionOrder.create({
    data: {
      orderNumber: `MO-${key}`,
      productId: product.id,
      bomId: bom.id,
      productionLineId: ids.line,
      outputWarehouseId: ids.warehouse,
      targetQuantity: options.planned,
      plannedStartDate: date('2026-03-02'),
      plannedEndDate: date('2026-03-02'),
      status: 'COMPLETED',
      createdById: userId,
    },
  });
  await db.productionOrderScheduleAllocation.create({
    data: {
      productionOrderId: order.id,
      productionLineScheduleId: scheduleId,
      plannedQuantity: options.planned,
      sequence: 1,
    },
  });
  if (options.produced === 0) return;
  const batch = await db.productionBatch.create({
    data: {
      batchNumber: `B-${key}`,
      productionOrderId: order.id,
      productId: product.id,
      quantityProduced: options.produced,
      productionDate: date('2026-03-02'),
    },
  });
  const ledger = (data: object) =>
    db.inventoryTransaction.create({
      data: {
        inventoryItemId: itemId,
        warehouseId: ids.warehouse,
        createdById: userId,
        ...data,
      } as never,
    });
  const posted = await ledger({
    transactionType: 'PRODUCTION_OUTPUT',
    quantity: options.produced,
    toStatus: 'WORK_IN_PROGRESS',
    referenceType: 'PRODUCTION_RESULT',
  });
  await db.productionResult.create({
    data: {
      productionOrderId: order.id,
      batchId: batch.id,
      productionLineScheduleId: scheduleId,
      producedQuantity: options.produced,
      inventoryTransactionId: posted.id,
      productionDate: date('2026-03-02'),
    },
  });
  const passed = options.passed ?? 0;
  const failed = options.failed ?? 0;
  if (passed + failed === 0) return;
  const inspection = await db.qualityInspection.create({
    data: {
      inspectionNumber: `QC-${key}`,
      productionOrderId: order.id,
      batchId: batch.id,
      inspectorId: employeeId,
      sourceInventoryStatus: 'WORK_IN_PROGRESS',
      inspectedQuantity: passed + failed,
      passedQuantity: passed,
      failedQuantity: failed,
      reworkQuantity: 0,
      status: failed ? 'PARTIALLY_PASSED' : 'PASSED',
      inspectionDate: date('2026-03-02'),
      submittedAt: at('15:00'),
    },
  });
  for (const [toStatus, quantity] of [
    ['AVAILABLE', passed],
    ['QUARANTINED', failed],
  ] as const) {
    if (quantity === 0) continue;
    await ledger({
      transactionType: 'STATUS_RECLASSIFICATION',
      quantity,
      fromStatus: 'WORK_IN_PROGRESS',
      toStatus,
      referenceType: 'QC_INSPECTION',
      referenceId: inspection.id,
    });
  }
}

/** A closed downtime interval, or an open one when `end` is missing. */
async function down(
  machine: number,
  start: string,
  end: string,
  extra: { downtimeType?: 'PLANNED' | 'UNPLANNED'; isLineStopping?: boolean } = {},
) {
  const verification = await db.machineReadinessVerification.create({
    data: {
      machineId: ids.machines[machine]!,
      result: 'PASSED',
      resultingStatus: 'IDLE',
      verifiedById: userId,
      verifiedAt: at(end),
    },
  });
  await db.machineDowntime.create({
    data: {
      machineId: ids.machines[machine]!,
      startTime: at(start),
      endTime: at(end),
      durationMinutes: (at(end).getTime() - at(start).getTime()) / 60_000,
      downtimeType: 'UNPLANNED',
      reason: 'Stop',
      closedByVerificationId: verification.id,
      ...extra,
    },
  });
}

const oee = async (query = RANGE) => (await get(`analytics/oee?${query}`)).body.data.total;

describe('intervals', () => {
  it('counts overlapping time once and removes holes', () => {
    expect(
      union([
        [0, 10],
        [5, 15],
        [20, 25],
        [25, 25],
      ]),
    ).toEqual([
      [0, 15],
      [20, 25],
    ]);
    expect(
      length(
        subtract(
          [[0, 100]],
          [
            [10, 20],
            [15, 30],
            [90, 200],
          ],
        ),
      ),
    ).toBe(70);
  });
});

describe('OEE', () => {
  it('matches the worked example of the requirements', async () => {
    const shift = await schedule();
    await output(shift.id, { cycle: 60, planned: 420, produced: 400, passed: 380, failed: 20 });
    await down(0, '08:00', '09:00');
    const total = await oee();
    expect(total).toMatchObject({
      plannedMinutes: 480,
      downtimeMinutes: 60,
      operatingMinutes: 420,
      availability: { value: '87.50', status: 'AVAILABLE' },
      performance: { value: '95.24' },
      quality: { value: '95.00' },
      oee: { value: '79.17', status: 'AVAILABLE' },
    });
    const production = (await get(`dashboard/production?${RANGE}`)).body.data;
    expect(production.achievement.value).toBe('95.24');
  });

  it('limits quality figures to the chosen production line', async () => {
    await output((await schedule()).id, {
      cycle: 60,
      planned: 10,
      produced: 10,
      passed: 9,
      failed: 1,
    });
    const other = await db.productionLine.create({
      data: { lineCode: 'L-2', name: 'Line 2', capacityPerShift: 1 },
    });
    const quality = async (line: string) =>
      (await get(`dashboard/quality?${RANGE}&productionLineId=${line}`)).body.data;
    expect(await quality(ids.line)).toMatchObject({ passed: '9', failed: '1' });
    expect(await quality(other.id)).toMatchObject({ passed: '0', failed: '0' });
  });

  it('subtracts exclusions once and only unplanned line-stopping downtime, unioned', async () => {
    const shift = await schedule();
    await db.productionScheduleExclusion.create({
      data: {
        productionLineScheduleId: shift.id,
        startAt: at('11:00'),
        endAt: at('12:00'),
        reason: 'Break',
      },
    });
    await output(shift.id, { cycle: 60, planned: 300, produced: 300, passed: 300 });
    await down(0, '08:00', '09:00');
    await down(1, '08:30', '09:30');
    // Inside the break, planned, or not stopping the line: none of these count.
    await down(0, '11:00', '12:00');
    await down(0, '13:00', '13:30', { downtimeType: 'PLANNED' });
    await down(1, '14:00', '14:30', { isLineStopping: false });
    expect(await oee()).toMatchObject({
      plannedMinutes: 420,
      downtimeMinutes: 90,
      operatingMinutes: 330,
      availability: { value: '78.57' },
    });
  });

  it('sums ideal time across products and marks undecided output provisional', async () => {
    const shift = await schedule();
    await output(shift.id, { cycle: 60, planned: 100, produced: 100, passed: 100 });
    await output(shift.id, { cycle: 120, planned: 120, produced: 120 });
    const total = await oee();
    // (100 × 60 s + 120 × 120 s) / 480 min
    expect(total.performance.value).toBe('70.83');
    expect(total.quality).toMatchObject({ value: '100.00', status: 'PROVISIONAL' });
    expect(total.oee).toMatchObject({ status: 'PROVISIONAL' });
    expect(total.oee.reason).toMatch(/awaits/);
  });

  it('is not available without a cycle time, a decision or a shift', async () => {
    expect((await oee()).availability).toMatchObject({ value: null, status: 'NOT_AVAILABLE' });
    const shift = await schedule();
    await output(shift.id, { cycle: null, planned: 10, produced: 10 });
    const total = await oee();
    expect(total.availability.value).toBe('100.00');
    expect(total.performance.status).toBe('NOT_AVAILABLE');
    expect(total.quality.status).toBe('NOT_AVAILABLE');
    expect(total.oee.value).toBeNull();
  });

  it('keeps to the Jakarta work dates and to shifts that have ended', async () => {
    const first = await schedule('2026-03-02');
    const next = await schedule('2026-03-03');
    const ahead = await schedule('2027-03-02');
    await output(first.id, { cycle: 60, planned: 100, produced: 50 });
    await output(next.id, { cycle: 60, planned: 100, produced: 100 });
    await output(ahead.id, { cycle: 60, planned: 100, produced: 0 });
    const production = async (query: string) =>
      (await get(`dashboard/production?${query}`)).body.data;
    expect((await production(RANGE)).planned).toBe('100');
    expect((await production('from=2026-03-02&to=2026-03-03')).achievement.value).toBe('75.00');
    expect((await production('from=2027-03-01&to=2027-03-03')).achievement.value).toBeNull();
    expect((await get('analytics/oee?from=2026-03-03&to=2026-03-02')).status).toBe(422);
    expect((await get('analytics/oee?from=2024-01-01&to=2026-01-01')).status).toBe(422);
  });
});

describe('dashboard permissions', () => {
  it('returns only the sections the role may read', async () => {
    const sections = async (role: string) =>
      Object.keys((await get('dashboard/summary', await token(role))).body.data.sections).sort();
    expect(await sections('Warehouse Staff')).toEqual(['inventory', 'procurement']);
    expect(await sections('HR Staff')).toEqual(['employees']);
    expect(await sections('Maintenance Staff')).toEqual(['maintenance', 'production']);
    expect(await sections('Executive')).toContain('oee');
  });

  it('guards domain, analytics and report endpoints', async () => {
    const warehouse = await token('Warehouse Staff');
    expect((await get('dashboard/quality', warehouse)).status).toBe(403);
    expect((await get('analytics/oee', warehouse)).status).toBe(403);
    expect((await get('reports/inventory', warehouse)).status).toBe(403);
    const quality = await token('Quality Control');
    expect((await get('reports/quality', quality)).status).toBe(200);
    expect((await get('reports/maintenance', quality)).status).toBe(403);
    expect((await get('reports/quality/export', quality)).status).toBe(403);
  });

  it('shows recent activity of readable domains only', async () => {
    for (const module of ['maintenance', 'procurement', 'users']) {
      await db.auditLog.create({
        data: { action: 'CREATE', module, entityType: 'x', newValue: { secret: 1 } },
      });
    }
    const response = await get('dashboard/recent-activities', await token('Maintenance Staff'));
    expect(response.body.data.map((row: { module: string }) => row.module)).toEqual([
      'maintenance',
    ]);
    expect(response.body.data[0]).not.toHaveProperty('newValue');
  });
});

describe('inventory figures and reports', () => {
  async function stock() {
    const material = await db.material.create({
      data: {
        materialCode: 'RM-1',
        name: '=HYPERLINK("x"), steel',
        unit: 'kg',
        unitCost: 100,
        minimumStock: 50,
        inventoryItem: { create: { itemType: 'RAW_MATERIAL' } },
      },
      include: { inventoryItem: true },
    });
    const balance = (status: 'AVAILABLE' | 'QUARANTINED', onHand: number, reserved = 0) =>
      db.inventoryBalance.create({
        data: {
          inventoryItemId: material.inventoryItem!.id,
          warehouseId: ids.warehouse,
          status,
          quantityOnHand: onHand,
          quantityReserved: reserved,
        },
      });
    await balance('AVAILABLE', 60, 20);
    await balance('QUARANTINED', 500);
  }

  it('values all stock but counts only unreserved Available as usable', async () => {
    await stock();
    const data = (await get('dashboard/inventory')).body.data;
    expect(data).toMatchObject({
      inventoryValue: '56000.00',
      availableValue: '6000.00',
      unreservedValue: '4000.00',
      lowStockCount: 1,
      turnover: { value: null, status: 'NOT_AVAILABLE' },
    });
  });

  it('pages, sorts and exports a report', async () => {
    await stock();
    const page = await get('reports/inventory?sortBy=onHand&sortOrder=desc&limit=1');
    expect(page.body.data[0]).toMatchObject({ status: 'QUARANTINED', value: '50000.00' });
    expect(page.body.meta).toMatchObject({ totalRecords: 2, totalPages: 2, period: null });
    expect((await get('reports/inventory?sortBy=password')).status).toBe(422);

    const file = await get('reports/inventory/export');
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toContain('forgeiq-inventory-');
    expect(file.text).toContain('"\'=HYPERLINK(""x""), steel"');
    expect(await db.auditLog.count({ where: { action: 'EXPORT' } })).toBe(1);
    expect((await get('reports/nothing/export')).status).toBe(400);
  });

  it('keeps low stock company-wide under a warehouse filter', async () => {
    await stock();
    const other = await db.warehouse.create({
      data: { warehouseCode: 'WH-2', name: 'Other', location: 'Bekasi' },
    });
    const data = (await get(`dashboard/inventory?warehouseId=${other.id}`)).body.data;
    expect(data.inventoryValue).toBe('0.00');
    expect(data.lowStock).toEqual([expect.objectContaining({ available: '40' })]);
  });

  it('counts downtime that is still open in the maintenance report', async () => {
    const order = await db.maintenanceWorkOrder.create({
      data: {
        workOrderNumber: 'WO-1',
        machineId: ids.machines[0]!,
        title: 'Spindle',
        description: 'Spindle stopped',
        maintenanceType: 'CORRECTIVE',
        scheduledDate: date('2026-03-02'),
      },
    });
    await db.machineDowntime.create({
      data: {
        machineId: ids.machines[0]!,
        workOrderId: order.id,
        startTime: new Date(Date.now() - 120 * 60_000),
        downtimeType: 'UNPLANNED',
        reason: 'Stop',
      },
    });
    const response = await get(`reports/maintenance?${RANGE}`);
    expect(Number(response.body.data[0].downtimeMinutes)).toBeGreaterThanOrEqual(120);
  });

  it('serves every report', async () => {
    for (const type of ['production', 'inventory', 'quality', 'maintenance', 'procurement']) {
      expect((await get(`reports/${type}`)).status).toBe(200);
    }
    for (const path of ['maintenance', 'procurement', 'employees', 'quality']) {
      expect((await get(`dashboard/${path}`)).status).toBe(200);
    }
    expect((await get('analytics/inventory-turnover')).body.data.value).toBeNull();
  });
});
