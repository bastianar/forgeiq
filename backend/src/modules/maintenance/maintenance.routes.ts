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
import { date, id, nonEmpty, text } from '../master-data/fields.js';
import * as downtime from './downtime.service.js';
import * as workOrders from './work-order.service.js';

const params = z.strictObject({ id });
const search = z.string().trim().max(100).optional();
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const maintenanceType = z.enum(['PREVENTIVE', 'CORRECTIVE', 'EMERGENCY']);
const downtimeType = z.enum(['PLANNED', 'UNPLANNED']);

const createSchema = z.strictObject({
  machineId: id,
  title: text(160),
  description: text(2000),
  maintenanceType,
  scheduledDate: date.nullish(),
});
const updateSchema = z
  .strictObject({
    title: text(160),
    description: text(2000),
    maintenanceType,
    scheduledDate: date.nullable(),
    assignedToId: id.nullable(),
    status: z.enum(['APPROVED', 'CANCELLED']),
  })
  .partial()
  .refine(nonEmpty, 'Nothing to change');
const downtimeSchema = z.strictObject({
  machineId: id,
  workOrderId: id.nullish(),
  startTime: instant,
  downtimeType,
  isLineStopping: z.boolean(),
  reason: text(1000),
  machineStatus: z.enum(['MAINTENANCE', 'BREAKDOWN']),
});
const verificationSchema = z
  .strictObject({
    result: z.enum(['PASSED', 'FAILED']),
    resultingStatus: z.enum(['OPERATIONAL', 'IDLE']).optional(),
    notes: text(1000).nullish(),
  })
  .refine((body) => (body.result === 'PASSED') === (body.resultingStatus !== undefined), {
    path: ['resultingStatus'],
    message: 'Give the resulting status when, and only when, the machine passed',
  });

const orderQuery = z.strictObject({
  ...paginationShape,
  search,
  status: z.enum(['OPEN', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
  maintenanceType: maintenanceType.optional(),
  machineId: id.optional(),
});
const downtimeQuery = z.strictObject({
  ...paginationShape,
  machineId: id.optional(),
  downtimeType: downtimeType.optional(),
  open: z.enum(['true', 'false']).optional(),
});
const verificationQuery = z.strictObject({ ...paginationShape, machineId: id.optional() });

export function maintenanceRouter(db: Database, env: Env): Router {
  const router = Router();
  const auth = authenticate(db, env.JWT_ACCESS_SECRET);
  const may = (permission: PermissionKey) => [auth, requirePermission(permission)];
  const read = may('maintenance.read');
  const create = may('maintenance.create');
  const manage = may('maintenance.manage');
  const actorOf = (req: Request, res: Response): PermittedActor => {
    const user = currentUser(res);
    return { userId: user.id, permissions: user.permissions, req };
  };
  const input = <B = unknown, Q = unknown>(res: Response) =>
    validatedInput<{ body: B; query: Q; params: { id: string } }>(res);

  /** A filtered, paginated list; the filters reach the service as parsed. */
  const list = <S extends z.ZodType<{ page: number; limit: number }>>(
    path: string,
    schema: S,
    message: string,
    load: (
      filters: Omit<z.infer<S>, 'page' | 'limit'> & { skip: number; take: number },
    ) => Promise<{ rows: object[]; totalRecords: number }>,
  ) =>
    router.get(path, ...read, validate({ query: schema }), async (_req, res) => {
      const { page, limit, ...filters } = input<unknown, z.infer<S>>(res).query;
      const result = await load({ ...filters, skip: (page - 1) * limit, take: limit });
      sendPage(res, result.rows, { page, limit, totalRecords: result.totalRecords }, message);
    });

  const root = '/maintenance/work-orders';
  list(root, orderQuery, 'Work orders', (query) => workOrders.listWorkOrders(db, query));
  list('/maintenance/downtime', downtimeQuery, 'Downtime', ({ open, ...query }) =>
    downtime.listDowntime(db, { ...query, open: open === undefined ? undefined : open === 'true' }),
  );
  list('/maintenance/verifications', verificationQuery, 'Readiness verifications', (query) =>
    downtime.listVerifications(db, query),
  );

  router.get(`${root}/:id`, ...read, validate({ params }), async (_req, res) => {
    sendSuccess(res, await workOrders.getWorkOrder(db, input(res).params.id), 'Work order');
  });
  router.post(root, ...create, validate({ body: createSchema }), async (req, res) => {
    const { body } = input<z.infer<typeof createSchema>>(res);
    const created = await workOrders.createWorkOrder(db, actorOf(req, res), body);
    sendSuccess(res, created, 'Work order created', 201);
  });
  router.patch(
    `${root}/:id`,
    ...manage,
    validate({ params, body: updateSchema }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof updateSchema>>(res);
      const updated = await workOrders.updateWorkOrder(db, actorOf(req, res), path.id, body);
      sendSuccess(res, updated, 'Work order updated');
    },
  );
  for (const step of ['start', 'complete'] as const) {
    router.post(`${root}/:id/${step}`, ...manage, validate({ params }), async (req, res) => {
      const id = input(res).params.id;
      const order = await workOrders.advanceWorkOrder(db, actorOf(req, res), id, step);
      sendSuccess(res, order, step === 'start' ? 'Work started' : 'Work completed');
    });
  }

  router.post(
    '/maintenance/downtime',
    ...manage,
    validate({ body: downtimeSchema }),
    async (req, res) => {
      const { body } = input<z.infer<typeof downtimeSchema>>(res);
      const created = await downtime.recordDowntime(db, actorOf(req, res), body);
      sendSuccess(res, created, 'Downtime recorded', 201);
    },
  );
  router.post(
    '/maintenance/machines/:id/verify-readiness',
    ...manage,
    validate({ params, body: verificationSchema }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof verificationSchema>>(res);
      const created = await downtime.verifyReadiness(db, actorOf(req, res), path.id, body);
      sendSuccess(res, created, 'Readiness verification recorded', 201);
    },
  );
  // Maintenance staff have no `employees.read`, so technicians are offered here by name.
  router.get('/maintenance/technician-options', ...manage, async (_req, res) => {
    const rows = await db.employee.findMany({
      where: { employmentStatus: 'ACTIVE' },
      select: { id: true, fullName: true, employeeNumber: true },
      orderBy: { employeeNumber: 'asc' },
    });
    sendPage(res, rows, { page: 1, limit: 1000, totalRecords: rows.length }, 'Technicians');
  });

  return router;
}
