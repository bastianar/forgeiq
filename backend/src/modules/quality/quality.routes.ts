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
import { date, decimal, id, nonEmpty, text } from '../master-data/fields.js';
import * as corrective from './corrective.service.js';
import * as disposition from './disposition.service.js';
import * as inspections from './inspection.service.js';

const params = z.strictObject({ id });
const search = z.string().trim().max(100).optional();
const amount = decimal(14, 4);
const note = text(1000).nullish();

const valuesShape = {
  inspectedQuantity: decimal(14, 4, { positive: true }),
  passedQuantity: amount,
  failedQuantity: amount,
  reworkQuantity: amount,
  inspectionDate: date.optional(),
  notes: note,
  defects: z
    .array(
      z.strictObject({
        defectCategoryId: id,
        quantity: decimal(14, 4, { positive: true }),
        description: note,
      }),
    )
    .max(30)
    .default([]),
};
const createSchema = z.strictObject({
  batchId: id,
  reinspectionOfId: id.optional(),
  ...valuesShape,
});
const updateSchema = z.strictObject(valuesShape);
const submitSchema = z.strictObject({ expectedUpdatedAt: z.iso.datetime().optional() }).default({});
const reworkSchema = z.strictObject({
  quantity: decimal(14, 4, { positive: true }),
  idempotencyKey: z.string().trim().min(8).max(100),
});
const inspectionQuery = z.strictObject({
  ...paginationShape,
  search,
  status: z.enum(['PENDING', 'PASSED', 'FAILED', 'REWORK_REQUIRED', 'PARTIALLY_PASSED']).optional(),
  batchId: id.optional(),
});
const batchQuery = z.strictObject({
  ...paginationShape,
  search,
  unresolved: z.enum(['true', 'false']).optional(),
});
const defectQuery = z.strictObject({
  ...paginationShape,
  defectCategoryId: id.optional(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  from: date.optional(),
  to: date.optional(),
});
const periodQuery = z.strictObject({ from: date.optional(), to: date.optional() });

const actionStatus = z.enum(['OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
const actionSchema = z.strictObject({
  inspectionId: id,
  description: text(1000),
  assignedToId: id,
  dueDate: date.nullish(),
});
const actionPatch = z
  .strictObject({
    description: text(1000),
    assignedToId: id,
    dueDate: date.nullable(),
    status: actionStatus,
  })
  .partial()
  .refine(nonEmpty, 'Nothing to change');
const actionQuery = z.strictObject({ ...paginationShape, status: actionStatus.optional() });

export function qualityRouter(db: Database, env: Env): Router {
  const router = Router();
  const auth = authenticate(db, env.JWT_ACCESS_SECRET);
  const may = (permission: PermissionKey) => [auth, requirePermission(permission)];
  const read = may('quality.read');
  const inspect = may('quality.inspect');
  const manage = may('quality.manage');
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

  const root = '/quality/inspections';
  list(root, inspectionQuery, 'Inspections', (query) => inspections.listInspections(db, query));
  list('/quality/batches', batchQuery, 'Batch dispositions', ({ unresolved, ...query }) =>
    disposition.listBatches(db, { ...query, unresolved: unresolved === 'true' }),
  );
  list('/quality/defects', defectQuery, 'Defects', (query) => disposition.listDefects(db, query));
  list('/quality/corrective-actions', actionQuery, 'Corrective actions', (query) =>
    corrective.listActions(db, query),
  );

  router.get(`${root}/:id`, ...read, validate({ params }), async (_req, res) => {
    sendSuccess(res, await inspections.getInspection(db, input(res).params.id), 'Inspection');
  });
  router.post(root, ...inspect, validate({ body: createSchema }), async (req, res) => {
    const { body } = input<z.infer<typeof createSchema>>(res);
    const created = await inspections.createInspection(db, actorOf(req, res), body);
    sendSuccess(res, created, 'Inspection saved', 201);
  });
  router.patch(
    `${root}/:id`,
    ...inspect,
    validate({ params, body: updateSchema }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof updateSchema>>(res);
      const updated = await inspections.updateInspection(db, actorOf(req, res), path.id, body);
      sendSuccess(res, updated, 'Inspection saved');
    },
  );
  router.post(
    `${root}/:id/submit`,
    ...inspect,
    validate({ params, body: submitSchema }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof submitSchema>>(res);
      const result = await inspections.submitInspection(db, actorOf(req, res), path.id, {
        expectedUpdatedAt: body.expectedUpdatedAt,
      });
      sendSuccess(res, result, 'Inspection submitted');
    },
  );
  router.post(
    `${root}/:id/complete-rework`,
    ...inspect,
    validate({ params, body: reworkSchema }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof reworkSchema>>(res);
      const { replayed } = await inspections.completeRework(db, actorOf(req, res), path.id, body);
      const inspection = await inspections.getInspection(db, path.id);
      sendSuccess(res, inspection, 'Rework completed', replayed ? 200 : 201);
    },
  );

  router.get('/quality/analysis', ...read, validate({ query: periodQuery }), async (_req, res) => {
    const { from, to } = input<unknown, z.infer<typeof periodQuery>>(res).query;
    const period = { ...(from && { from }), ...(to && { to }) };
    sendSuccess(res, await disposition.analyse(db, period), 'Quality analysis');
  });

  router.post(
    '/quality/corrective-actions',
    ...manage,
    validate({ body: actionSchema }),
    async (req, res) => {
      const { body } = input<z.infer<typeof actionSchema>>(res);
      const created = await corrective.createAction(db, actorOf(req, res), body);
      sendSuccess(res, created, 'Corrective action created', 201);
    },
  );
  router.patch(
    '/quality/corrective-actions/:id',
    ...manage,
    validate({ params, body: actionPatch }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof actionPatch>>(res);
      const updated = await corrective.updateAction(db, actorOf(req, res), path.id, body);
      sendSuccess(res, updated, 'Corrective action updated');
    },
  );
  // Quality staff have no `employees.read`, so assignees are offered here by name.
  router.get('/quality/assignee-options', ...manage, async (_req, res) => {
    const rows = await db.employee.findMany({
      where: { employmentStatus: 'ACTIVE' },
      select: { id: true, fullName: true, employeeNumber: true },
      orderBy: { employeeNumber: 'asc' },
    });
    sendPage(res, rows, { page: 1, limit: 1000, totalRecords: rows.length }, 'Assignees');
  });

  return router;
}
