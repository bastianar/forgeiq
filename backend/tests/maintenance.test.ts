import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer, createTestUser, db, login, newApp, resetDatabase } from './helpers/app.js';

let app: Express;
let maintenance: string;
let viewer: string;
let warehouseStaff: string;
let ids: { machine: string; other: string; line: string; technician: string };

const token = async (role: string) =>
  (await login(app, (await createTestUser(role)).email)).accessToken;

beforeEach(async () => {
  await resetDatabase();
  app = newApp();
  maintenance = await token('Maintenance Staff');
  viewer = await token('Production Manager');
  warehouseStaff = await token('Warehouse Staff');
  const department = await db.department.create({ data: { name: 'Maintenance' } });
  const technician = await db.employee.create({
    data: {
      employeeNumber: 'E-1',
      fullName: 'Technician',
      departmentId: department.id,
      position: 'Technician',
      hireDate: new Date('2024-01-01'),
    },
  });
  const line = await db.productionLine.create({
    data: { lineCode: 'L-1', name: 'Line', capacityPerShift: 100 },
  });
  const machine = (code: string) =>
    db.machine.create({ data: { machineCode: code, name: code, productionLineId: line.id } });
  ids = {
    machine: (await machine('M-1')).id,
    other: (await machine('M-2')).id,
    line: line.id,
    technician: technician.id,
  };
});
afterAll(() => db.$disconnect());

const url = (path: string) => `/api/v1/maintenance/${path}`;
const get = (path: string, as = maintenance) => request(app).get(url(path)).set(bearer(as));
const post = (path: string, body?: object, as = maintenance) =>
  request(app).post(url(path)).set(bearer(as)).send(body);
const patch = (path: string, body: object, as = maintenance) =>
  request(app).patch(url(path)).set(bearer(as)).send(body);

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const machineStatus = async (id = ids.machine) =>
  (await db.machine.findUniqueOrThrow({ where: { id } })).status;

async function workOrder(machineId = ids.machine) {
  const response = await post('work-orders', {
    machineId,
    title: 'Replace seal',
    description: 'The seal leaks',
    maintenanceType: 'CORRECTIVE',
  });
  expect(response.status).toBe(201);
  return response.body.data.id as string;
}

async function startedOrder(machineId = ids.machine) {
  const id = await workOrder(machineId);
  await patch(`work-orders/${id}`, { status: 'APPROVED', assignedToId: ids.technician });
  expect((await post(`work-orders/${id}/start`)).status).toBe(200);
  return id;
}

const downtime = (extra: object = {}) =>
  post('downtime', {
    machineId: ids.machine,
    startTime: ago(90),
    downtimeType: 'UNPLANNED',
    isLineStopping: true,
    reason: 'Seal failure',
    machineStatus: 'BREAKDOWN',
    ...extra,
  });

const verify = (result: 'PASSED' | 'FAILED', machineId = ids.machine) =>
  post(`machines/${machineId}/verify-readiness`, {
    result,
    ...(result === 'PASSED' && { resultingStatus: 'IDLE' }),
  });

describe('work orders', () => {
  it('follows the allowed transitions and never reopens a finished one', async () => {
    const id = await workOrder();
    expect((await post(`work-orders/${id}/start`)).status).toBe(409);
    expect((await post(`work-orders/${id}/complete`)).status).toBe(409);
    const approved = await patch(`work-orders/${id}`, { status: 'APPROVED' });
    expect(approved.body.data.approvedAt).not.toBeNull();
    // A technician is needed, and the approved description is fixed.
    expect((await post(`work-orders/${id}/start`)).status).toBe(422);
    expect((await patch(`work-orders/${id}`, { title: 'Other' })).status).toBe(409);
    await patch(`work-orders/${id}`, { assignedToId: ids.technician });
    expect((await post(`work-orders/${id}/start`)).status).toBe(200);
    expect((await patch(`work-orders/${id}`, { status: 'CANCELLED' })).status).toBe(409);
    expect((await patch(`work-orders/${id}`, { assignedToId: null })).status).toBe(422);
    expect((await post(`work-orders/${id}/complete`)).body.data.status).toBe('COMPLETED');
    expect((await patch(`work-orders/${id}`, { scheduledDate: '2027-01-01' })).status).toBe(409);
    expect((await post(`work-orders/${id}/start`)).status).toBe(409);
    // Neither starting nor completing changes the machine.
    expect(await machineStatus()).toBe('OPERATIONAL');
  });

  it('does not start work on a deactivated machine', async () => {
    const id = await workOrder();
    await patch(`work-orders/${id}`, { status: 'APPROVED', assignedToId: ids.technician });
    await db.machine.update({ where: { id: ids.machine }, data: { isActive: false } });
    expect((await post(`work-orders/${id}/start`)).status).toBe(422);
  });

  it('keeps maintenance changes to maintenance staff', async () => {
    const id = await workOrder();
    expect((await get('work-orders', viewer)).body.data).toHaveLength(1);
    expect((await get('work-orders', warehouseStaff)).status).toBe(403);
    expect((await patch(`work-orders/${id}`, { status: 'APPROVED' }, viewer)).status).toBe(403);
    expect((await post('downtime', {}, viewer)).status).toBe(403);
  });
});

describe('downtime and readiness', () => {
  it('ends downtime only through a passed verification', async () => {
    const order = await startedOrder();
    expect((await downtime({ workOrderId: order })).status).toBe(201);
    expect(await machineStatus()).toBe('BREAKDOWN');
    expect((await verify('PASSED')).status).toBe(409);

    await post(`work-orders/${order}/complete`);
    expect((await get('downtime?open=true')).body.data).toHaveLength(1);
    expect(await machineStatus()).toBe('BREAKDOWN');

    expect((await verify('FAILED')).status).toBe(201);
    expect(await machineStatus()).toBe('BREAKDOWN');
    expect((await get('downtime?open=true')).body.data).toHaveLength(1);

    expect((await verify('PASSED')).status).toBe(201);
    expect(await machineStatus()).toBe('IDLE');
    const [closed] = (await get('downtime')).body.data;
    expect(closed.endTime).not.toBeNull();
    expect(Number(closed.durationMinutes)).toBeGreaterThan(89);
    expect(closed.closedByVerificationId).not.toBeNull();
    expect((await get(`verifications?machineId=${ids.machine}`)).body.data).toHaveLength(2);
    expect((await verify('PASSED')).status).toBe(409);
  });

  it('refuses verification while any work on the machine is in progress', async () => {
    await downtime();
    await startedOrder();
    expect((await verify('PASSED')).status).toBe(409);
  });

  it('records one interval at a time for a machine', async () => {
    await downtime();
    expect((await downtime({ startTime: ago(10) })).status).toBe(409);
    await verify('PASSED');
    // Starting inside the closed interval would count the same minutes twice.
    expect((await downtime({ startTime: ago(30) })).status).toBe(409);
    expect((await downtime({ startTime: new Date().toISOString() })).status).toBe(201);
    expect((await downtime({ machineId: ids.other })).status).toBe(201);
  });

  it('checks the start time and the work order', async () => {
    expect((await downtime({ startTime: ago(-60) })).status).toBe(422);
    const elsewhere = await workOrder(ids.other);
    expect((await downtime({ workOrderId: elsewhere })).status).toBe(422);
    expect((await downtime({ endTime: ago(1) })).status).toBe(400);
    expect((await verify('PASSED')).status).toBe(409);
  });

  it('pins a machine with history to its line and keeps a down machine active', async () => {
    await downtime();
    const elsewhere = await db.productionLine.create({
      data: { lineCode: 'L-2', name: 'Line 2', capacityPerShift: 100 },
    });
    expect((await patch(`machines/${ids.machine}`, { isActive: false })).status).toBe(422);
    expect(
      (await patch(`machines/${ids.machine}`, { productionLineId: elsewhere.id })).status,
    ).toBe(422);
  });

  it('keeps verification history unchangeable', async () => {
    await downtime();
    await verify('FAILED');
    await expect(
      db.machineReadinessVerification.updateMany({ data: { notes: 'x' } }),
    ).rejects.toThrow(/append-only/);
  });
});
