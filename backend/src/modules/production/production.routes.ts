import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { authenticate, currentUser, requirePermission } from '../../middleware/authenticate.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { PermissionKey } from '../../shared/constants/permissions.js';
import type { Database } from '../../shared/db/prisma.js';
import type { PermittedActor } from '../../shared/db/workflow.js';
import { paginationShape, sendPage } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import { date, decimal, id, nonEmpty, text, toTime } from '../master-data/fields.js';
import * as execution from './execution.service.js';
import * as orders from './order.service.js';
import * as schedules from './schedule.service.js';

const params = z.strictObject({ id });
const search = z.string().trim().max(100).optional();
const positive = decimal(14, 4, { positive: true });
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const idempotencyKey = z.string().trim().min(8).max(100);
const priority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);

const orderShape = {
  productId: id,
  bomId: id,
  productionLineId: id,
  outputWarehouseId: id,
  targetQuantity: positive,
  plannedStartDate: date,
  plannedEndDate: date,
  priority,
};
const orderSchema = z.strictObject(orderShape);
const orderPatch = z.strictObject(orderShape).partial().refine(nonEmpty, 'Nothing to change');
const orderQuery = z.strictObject({
  ...paginationShape,
  search,
  status: z.enum(['DRAFT', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
  priority: priority.optional(),
  productionLineId: id.optional(),
});
const allocationSchema = z.strictObject({
  allocations: z
    .array(z.strictObject({ productionLineScheduleId: id, plannedQuantity: positive }))
    .max(60),
});

const scheduleShape = {
  shiftId: id,
  workDate: date,
  plannedStartAt: instant,
  plannedEndAt: instant,
};
const scheduleSchema = z.strictObject({ productionLineId: id, ...scheduleShape });
const schedulePatch = z
  .strictObject({ ...scheduleShape, status: z.enum(['CONFIRMED', 'CANCELLED']) })
  .partial()
  .refine(nonEmpty, 'Nothing to change');
const scheduleQuery = z.strictObject({
  ...paginationShape,
  productionLineId: id.optional(),
  status: z.enum(['PLANNED', 'CONFIRMED', 'CANCELLED']).optional(),
  from: date.optional(),
  to: date.optional(),
});
const exclusionSchema = z.strictObject({
  exclusions: z
    .array(z.strictObject({ startAt: instant, endAt: instant, reason: text(200) }))
    .max(20),
});

const resultSchema = z.strictObject({
  productionLineScheduleId: id,
  producedQuantity: positive,
  batchId: id.optional(),
  productionDate: date.optional(),
  notes: text(500).nullish(),
  idempotencyKey,
});
const consumptionSchema = z.strictObject({
  materialId: id,
  warehouseId: id,
  quantity: positive,
  idempotencyKey,
});

export function productionRouter(db: Database, env: Env): Router {
  const router = Router();
  const auth = authenticate(db, env.JWT_ACCESS_SECRET);
  const may = (permission: PermissionKey) => [auth, requirePermission(permission)];
  const read = may('production.read');
  const actorOf = (req: Request, res: Response): PermittedActor => {
    const user = currentUser(res);
    return { userId: user.id, permissions: user.permissions, req };
  };
  const input = <B = unknown, Q = unknown>(res: Response) =>
    validatedInput<{ body: B; query: Q; params: { id: string } }>(res);
  const paged = (
    res: Response,
    { page, limit }: { page: number; limit: number },
    result: { rows: object[]; totalRecords: number },
    message: string,
  ) => sendPage(res, result.rows, { page, limit, totalRecords: result.totalRecords }, message);

  const root = '/production/orders';
  router.get(root, ...read, validate({ query: orderQuery }), async (_req, res) => {
    const { query } = input<unknown, z.infer<typeof orderQuery>>(res);
    const { page, limit, ...filters } = query;
    const result = await orders.listOrders(db, {
      ...filters,
      skip: (page - 1) * limit,
      take: limit,
    });
    paged(res, query, result, 'Production orders');
  });
  router.get(`${root}/:id`, ...read, validate({ params }), async (_req, res) => {
    sendSuccess(res, await orders.getOrder(db, input(res).params.id), 'Production order');
  });
  router.post(
    root,
    ...may('production.create'),
    validate({ body: orderSchema }),
    async (req, res) => {
      const { body } = input<z.infer<typeof orderSchema>>(res);
      const created = await orders.createOrder(db, actorOf(req, res), body);
      sendSuccess(res, created, 'Production order created', 201);
    },
  );
  router.patch(
    `${root}/:id`,
    ...may('production.update'),
    validate({ params, body: orderPatch }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof orderPatch>>(res);
      const updated = await orders.updateOrder(db, actorOf(req, res), path.id, body);
      sendSuccess(res, updated, 'Production order updated');
    },
  );
  const actions: Record<orders.OrderAction, PermissionKey> = {
    plan: 'production.plan',
    start: 'production.start',
    complete: 'production.complete',
    cancel: 'production.cancel',
  };
  for (const [action, permission] of Object.entries(actions)) {
    router.post(
      `${root}/:id/${action}`,
      ...may(permission),
      validate({ params }),
      async (req, res) => {
        const result = await orders.actOnOrder(
          db,
          actorOf(req, res),
          input(res).params.id,
          action as orders.OrderAction,
        );
        sendSuccess(res, result, 'Production order updated');
      },
    );
  }

  router.get(
    `${root}/:id/schedule-allocations`,
    ...read,
    validate({ params }),
    async (_req, res) => {
      const order = await orders.getOrder(db, input(res).params.id);
      sendSuccess(res, order.allocations, 'Schedule allocations');
    },
  );
  router.put(
    `${root}/:id/schedule-allocations`,
    ...may('production.plan'),
    validate({ params, body: allocationSchema }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof allocationSchema>>(res);
      const order = await orders.replaceAllocations(
        db,
        actorOf(req, res),
        path.id,
        body.allocations,
      );
      sendSuccess(res, order.allocations, 'Schedule allocations saved');
    },
  );

  router.get(`${root}/:id/results`, ...read, validate({ params }), async (_req, res) => {
    sendSuccess(res, await execution.listResults(db, input(res).params.id), 'Production results');
  });
  router.post(
    `${root}/:id/results`,
    ...may('production.update'),
    validate({ params, body: resultSchema }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof resultSchema>>(res);
      const { result, replayed } = await execution.recordResult(
        db,
        actorOf(req, res),
        path.id,
        body,
      );
      sendSuccess(res, result, 'Output recorded', replayed ? 200 : 201);
    },
  );
  router.get(
    `${root}/:id/material-consumptions`,
    ...read,
    validate({ params }),
    async (_req, res) => {
      const rows = await execution.listConsumptions(db, input(res).params.id);
      sendSuccess(res, rows, 'Material consumption');
    },
  );
  router.post(
    `${root}/:id/material-consumptions`,
    ...may('production.update'),
    validate({ params, body: consumptionSchema }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof consumptionSchema>>(res);
      const { consumption, replayed } = await execution.recordConsumption(
        db,
        actorOf(req, res),
        path.id,
        body,
      );
      sendSuccess(res, consumption, 'Material consumed', replayed ? 200 : 201);
    },
  );
  router.get('/production/batches/:id', ...read, validate({ params }), async (_req, res) => {
    sendSuccess(res, await execution.getBatch(db, input(res).params.id), 'Production batch');
  });

  // Planners have no `employees.read`, so shifts are offered here by name and hours.
  router.get('/production/shift-options', ...read, async (_req, res) => {
    const rows = await db.shift.findMany({
      where: { isActive: true },
      orderBy: { startTime: 'asc' },
    });
    const options = rows.map(({ id: shiftId, name, startTime, endTime }) => ({
      id: shiftId,
      name,
      startTime: toTime(startTime),
      endTime: toTime(endTime),
    }));
    paged(res, { page: 1, limit: 100 }, { rows: options, totalRecords: options.length }, 'Shifts');
  });

  const scheduleRoot = '/production/line-schedules';
  router.get(scheduleRoot, ...read, validate({ query: scheduleQuery }), async (_req, res) => {
    const { query } = input<unknown, z.infer<typeof scheduleQuery>>(res);
    const { page, limit, ...filters } = query;
    const result = await schedules.listSchedules(db, {
      ...filters,
      skip: (page - 1) * limit,
      take: limit,
    });
    paged(res, query, result, 'Line schedules');
  });
  router.get(`${scheduleRoot}/:id`, ...read, validate({ params }), async (_req, res) => {
    sendSuccess(res, await schedules.getSchedule(db, input(res).params.id), 'Line schedule');
  });
  router.post(
    scheduleRoot,
    ...may('production.plan'),
    validate({ body: scheduleSchema }),
    async (req, res) => {
      const { body } = input<z.infer<typeof scheduleSchema>>(res);
      const created = await schedules.createSchedule(db, actorOf(req, res), body);
      sendSuccess(res, created, 'Schedule created', 201);
    },
  );
  router.patch(
    `${scheduleRoot}/:id`,
    ...may('production.plan'),
    validate({ params, body: schedulePatch }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof schedulePatch>>(res);
      const updated = await schedules.updateSchedule(db, actorOf(req, res), path.id, body);
      sendSuccess(res, updated, 'Schedule updated');
    },
  );
  router.get(`${scheduleRoot}/:id/exclusions`, ...read, validate({ params }), async (_req, res) => {
    sendSuccess(res, await schedules.listExclusions(db, input(res).params.id), 'Planned stops');
  });
  router.put(
    `${scheduleRoot}/:id/exclusions`,
    ...may('production.plan'),
    validate({ params, body: exclusionSchema }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof exclusionSchema>>(res);
      const saved = await schedules.replaceExclusions(
        db,
        actorOf(req, res),
        path.id,
        body.exclusions,
      );
      sendSuccess(res, saved, 'Planned stops saved');
    },
  );

  return router;
}
