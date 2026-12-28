import type { Prisma, ScheduleStatus } from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import {
  notFound,
  requireStatus,
  transaction,
  type PermittedActor,
} from '../../shared/db/workflow.js';
import { AppError } from '../../shared/errors/app-error.js';
import { invalid, lockRow, mapUniqueViolation, requireUsable } from '../master-data/references.js';
import { audit, jakartaDate } from './common.js';

export interface ScheduleInput {
  productionLineId: string;
  shiftId: string;
  workDate: Date;
  plannedStartAt: Date;
  plannedEndAt: Date;
}

export interface Exclusion {
  startAt: Date;
  endAt: Date;
  reason: string;
}

const include = {
  productionLine: { select: { id: true, lineCode: true, name: true, capacityPerShift: true } },
  shift: { select: { id: true, name: true } },
  exclusions: { orderBy: { startAt: 'asc' } },
  allocations: {
    where: { productionOrder: { status: { not: 'CANCELLED' } } },
    select: {
      plannedQuantity: true,
      productionOrder: { select: { id: true, orderNumber: true, status: true } },
    },
  },
} satisfies Prisma.ProductionLineScheduleInclude;

const load = (tx: DbClient, id: string) =>
  tx.productionLineSchedule.findUniqueOrThrow({ where: { id }, include });

export async function listSchedules(
  db: Database,
  query: {
    skip: number;
    take: number;
    productionLineId?: string | undefined;
    status?: ScheduleStatus | undefined;
    from?: Date | undefined;
    to?: Date | undefined;
  },
) {
  const where: Prisma.ProductionLineScheduleWhereInput = {
    ...(query.productionLineId && { productionLineId: query.productionLineId }),
    ...(query.status && { status: query.status }),
    ...((query.from || query.to) && {
      workDate: { ...(query.from && { gte: query.from }), ...(query.to && { lte: query.to }) },
    }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.productionLineSchedule.findMany({
      where,
      include,
      orderBy: [{ plannedStartAt: 'desc' }, { productionLine: { lineCode: 'asc' } }],
      skip: query.skip,
      take: query.take,
    }),
    db.productionLineSchedule.count({ where }),
  ]);
  return { rows, totalRecords };
}

export async function getSchedule(db: Database, id: string) {
  const found = await db.productionLineSchedule.findUnique({ where: { id }, include });
  if (!found) throw notFound('Line schedule');
  return found;
}

export async function listExclusions(db: Database, scheduleId: string) {
  return (await getSchedule(db, scheduleId)).exclusions;
}

function checkTimes(input: { workDate: Date; plannedStartAt: Date; plannedEndAt: Date }): void {
  const length = input.plannedEndAt.getTime() - input.plannedStartAt.getTime();
  if (length <= 0) throw invalid('plannedEndAt', 'The end must be after the start');
  if (length > 24 * 3_600_000) throw invalid('plannedEndAt', 'A shift cannot exceed 24 hours');
  if (jakartaDate(input.plannedStartAt).getTime() !== input.workDate.getTime()) {
    throw invalid('workDate', 'The work date must be the start date in Asia/Jakarta');
  }
}

function checkExclusions(
  schedule: { plannedStartAt: Date; plannedEndAt: Date },
  exclusions: Exclusion[],
): void {
  const sorted = [...exclusions].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  sorted.forEach((exclusion, index) => {
    if (exclusion.endAt <= exclusion.startAt) {
      throw invalid('exclusions', 'Each stop must end after it starts');
    }
    if (exclusion.startAt < schedule.plannedStartAt || exclusion.endAt > schedule.plannedEndAt) {
      throw invalid('exclusions', 'Stops must lie within the schedule');
    }
    if (index > 0 && exclusion.startAt < sorted[index - 1]!.endAt) {
      throw invalid('exclusions', 'Stops cannot overlap each other');
    }
  });
}

export function createSchedule(db: Database, actor: PermittedActor, input: ScheduleInput) {
  return transaction(db, async (tx) => {
    await requireUsable(
      tx,
      'production_lines',
      input.productionLineId,
      'productionLineId',
      'Production line',
    );
    await requireUsable(tx, 'shifts', input.shiftId, 'shiftId', 'Shift');
    checkTimes(input);
    const created = await tx.productionLineSchedule.create({
      data: { ...input, createdById: actor.userId },
    });
    const result = await load(tx, created.id);
    await audit(tx, actor, 'CREATE', 'line_schedule', created.id, result);
    return result;
  }).catch(mapUniqueViolation('This line already has a schedule for that shift and date'));
}

/**
 * Locks the line, then the schedule. Confirmations on one line are therefore
 * serialised, so two overlapping ones cannot both pass the check.
 */
async function lockSchedule(tx: DbClient, id: string) {
  const found = await tx.productionLineSchedule.findUnique({ where: { id } });
  if (!found) throw notFound('Line schedule');
  await lockRow(tx, 'production_lines', found.productionLineId);
  await lockRow(tx, 'production_line_schedules', id);
  return load(tx, id);
}

const started = (schedule: Awaited<ReturnType<typeof load>>) =>
  schedule.allocations.some(({ productionOrder }) =>
    ['IN_PROGRESS', 'COMPLETED'].includes(productionOrder.status),
  );

const startedError = () =>
  new AppError(
    409,
    'INVALID_STATUS_TRANSITION',
    'Production has started on this schedule, so it cannot change',
  );

export function updateSchedule(
  db: Database,
  actor: PermittedActor,
  id: string,
  input: {
    shiftId?: string | undefined;
    workDate?: Date | undefined;
    plannedStartAt?: Date | undefined;
    plannedEndAt?: Date | undefined;
    status?: 'CONFIRMED' | 'CANCELLED' | undefined;
  },
) {
  return transaction(db, async (tx) => {
    const current = await lockSchedule(tx, id);
    requireStatus(current, ['PLANNED', 'CONFIRMED'], 'change a schedule');
    if (started(current)) throw startedError();

    const { status, shiftId, ...times } = input;
    if (status === 'CANCELLED' && current.allocations.length > 0) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        'Move the orders allocated to this schedule first',
      );
    }
    if (shiftId) await requireUsable(tx, 'shifts', shiftId, 'shiftId', 'Shift');
    const next = {
      workDate: times.workDate ?? current.workDate,
      plannedStartAt: times.plannedStartAt ?? current.plannedStartAt,
      plannedEndAt: times.plannedEndAt ?? current.plannedEndAt,
    };
    const nextStatus = status ?? current.status;
    if (nextStatus !== 'CANCELLED') {
      checkTimes(next);
      checkExclusions(next, current.exclusions);
    }
    if (nextStatus === 'CONFIRMED') {
      const clash = await tx.productionLineSchedule.findFirst({
        where: {
          id: { not: id },
          productionLineId: current.productionLineId,
          status: 'CONFIRMED',
          plannedStartAt: { lt: next.plannedEndAt },
          plannedEndAt: { gt: next.plannedStartAt },
        },
      });
      if (clash) {
        throw new AppError(
          409,
          'PRODUCTION_ORDER_CONFLICT',
          'This overlaps another confirmed schedule on the same line',
        );
      }
    }
    await tx.productionLineSchedule.update({
      where: { id },
      data: { ...next, status: nextStatus, ...(shiftId && { shiftId }) },
    });
    const result = await load(tx, id);
    await audit(tx, actor, 'UPDATE', 'line_schedule', id, result);
    return result;
  }).catch(mapUniqueViolation('This line already has a schedule for that shift and date'));
}

export function replaceExclusions(
  db: Database,
  actor: PermittedActor,
  id: string,
  exclusions: Exclusion[],
) {
  return transaction(db, async (tx) => {
    const current = await lockSchedule(tx, id);
    requireStatus(current, ['PLANNED', 'CONFIRMED'], 'change planned stops');
    if (started(current)) throw startedError();
    checkExclusions(current, exclusions);
    await tx.productionLineSchedule.update({
      where: { id },
      data: { exclusions: { deleteMany: {}, create: exclusions }, updatedAt: new Date() },
    });
    const result = await load(tx, id);
    await audit(tx, actor, 'UPDATE_EXCLUSIONS', 'line_schedule', id, result);
    return result.exclusions;
  });
}
