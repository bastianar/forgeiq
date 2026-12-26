import type { Request, Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { authenticate, currentUser, requirePermission } from '../../middleware/authenticate.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { sendPage } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import { recordAudit } from '../audit/audit.service.js';
import { date, id, listShape, nonEmpty, toDate } from './fields.js';
import { lockRow, mapUniqueViolation, requireUsable } from './references.js';

const createSchema = z.strictObject({ employeeId: id, shiftId: id, workDate: date });
const updateSchema = z
  .strictObject({ shiftId: id, workDate: date })
  .partial()
  .refine(nonEmpty, 'Nothing to update');
const listSchema = z.strictObject({
  ...listShape,
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  employeeId: id.optional(),
  shiftId: id.optional(),
  dateFrom: date.optional(),
  dateTo: date.optional(),
});
const idParams = z.object({ id });

const select = {
  id: true,
  workDate: true,
  createdAt: true,
  employee: { select: { id: true, employeeNumber: true, fullName: true } },
  shift: { select: { id: true, name: true } },
} as const;

type AssignmentRow = Prisma.EmployeeShiftAssignmentGetPayload<{ select: typeof select }>;
const toDto = (row: AssignmentRow) => ({ ...row, workDate: toDate(row.workDate) });

const notFound = () => new AppError(404, 'RESOURCE_NOT_FOUND', 'Shift assignment not found');
const duplicate = mapUniqueViolation('This employee already has a shift on that date');

async function readAssignment(db: DbClient, assignmentId: string) {
  const row = await db.employeeShiftAssignment.findUnique({
    where: { id: assignmentId },
    select,
  });
  if (!row) throw notFound();
  return toDto(row);
}

type Assignment = ReturnType<typeof toDto>;

async function audit(
  tx: DbClient,
  req: Request,
  userId: string,
  action: 'CREATED' | 'UPDATED' | 'REMOVED',
  previous: Assignment | undefined,
  next: Assignment | undefined,
) {
  const json = (value: object) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  await recordAudit(tx, req, {
    userId,
    action: `SHIFT_ASSIGNMENT_${action}`,
    module: 'employees',
    entityType: 'shift_assignment',
    entityId: (next ?? previous)!.id,
    ...(previous && { previousValue: json(previous) }),
    ...(next && { newValue: json(next) }),
  });
}

export function registerAssignmentRoutes(router: Router, db: Database, env: Env): void {
  const auth = authenticate(db, env.JWT_ACCESS_SECRET);
  const read = [auth, requirePermission('employees.read')] as const;
  const write = [auth, requirePermission('employees.manage')] as const;
  const path = '/employee-shift-assignments';

  router.get(path, ...read, validate({ query: listSchema }), async (_req, res) => {
    const { query } = validatedInput<{ query: z.infer<typeof listSchema> }>(res);
    const { page, limit, search, employeeId, shiftId, dateFrom, dateTo, sortOrder } = query;
    const where: Prisma.EmployeeShiftAssignmentWhereInput = {
      ...(employeeId && { employeeId }),
      ...(shiftId && { shiftId }),
      ...((dateFrom || dateTo) && {
        workDate: { ...(dateFrom && { gte: dateFrom }), ...(dateTo && { lte: dateTo }) },
      }),
      ...(search && {
        employee: {
          OR: [
            { fullName: { contains: search, mode: 'insensitive' } },
            { employeeNumber: { contains: search, mode: 'insensitive' } },
          ],
        },
      }),
    };
    const [rows, totalRecords] = await db.$transaction([
      db.employeeShiftAssignment.findMany({
        where,
        select,
        orderBy: [{ workDate: sortOrder }, { employee: { fullName: 'asc' } }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.employeeShiftAssignment.count({ where }),
    ]);
    sendPage(res, rows.map(toDto), { page, limit, totalRecords }, 'Shift assignment list');
  });

  router.post(path, ...write, validate({ body: createSchema }), async (req, res) => {
    const { body } = validatedInput<{ body: z.infer<typeof createSchema> }>(res);
    const actor = currentUser(res);
    const assignment = await db
      .$transaction(async (tx) => {
        await requireUsable(tx, 'employees', body.employeeId, 'employeeId', 'Employee');
        await requireUsable(tx, 'shifts', body.shiftId, 'shiftId', 'Shift');
        const { id: assignmentId } = await tx.employeeShiftAssignment.create({ data: body });
        const created = await readAssignment(tx, assignmentId);
        await audit(tx, req, actor.id, 'CREATED', undefined, created);
        return created;
      })
      .catch(duplicate);
    sendSuccess(res, assignment, 'Shift assigned', 201);
  });

  router.patch(
    `${path}/:id`,
    ...write,
    validate({ params: idParams, body: updateSchema }),
    async (req, res) => {
      const { params, body } = validatedInput<{
        params: { id: string };
        body: z.infer<typeof updateSchema>;
      }>(res);
      const actor = currentUser(res);
      const assignment = await db
        .$transaction(async (tx) => {
          await lockRow(tx, 'employee_shift_assignments', params.id);
          const before = await readAssignment(tx, params.id);
          await requireUsable(tx, 'employees', before.employee.id, 'employeeId', 'Employee');
          if (body.shiftId && body.shiftId !== before.shift.id) {
            await requireUsable(tx, 'shifts', body.shiftId, 'shiftId', 'Shift');
          }
          await tx.employeeShiftAssignment.update({
            where: { id: params.id },
            data: {
              ...(body.shiftId && { shiftId: body.shiftId }),
              ...(body.workDate && { workDate: body.workDate }),
            },
          });
          const after = await readAssignment(tx, params.id);
          await audit(tx, req, actor.id, 'UPDATED', before, after);
          return after;
        })
        .catch(duplicate);
      sendSuccess(res, assignment, 'Shift assignment updated');
    },
  );

  router.delete(`${path}/:id`, ...write, validate({ params: idParams }), async (req, res) => {
    const { params } = validatedInput<{ params: { id: string } }>(res);
    const actor = currentUser(res);
    await db.$transaction(async (tx) => {
      await lockRow(tx, 'employee_shift_assignments', params.id);
      const before = await readAssignment(tx, params.id);
      await tx.employeeShiftAssignment.delete({ where: { id: params.id } });
      await audit(tx, req, actor.id, 'REMOVED', before, undefined);
    });
    sendSuccess(res, null, 'Shift assignment removed');
  });
}
