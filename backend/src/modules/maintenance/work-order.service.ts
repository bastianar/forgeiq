import type { MaintenanceType, Prisma, WorkOrderStatus } from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import {
  nextNumber,
  notFound,
  requireStatus,
  transaction,
  type PermittedActor,
} from '../../shared/db/workflow.js';
import { AppError } from '../../shared/errors/app-error.js';
import { invalid, lockRow, requireUsable } from '../master-data/references.js';
import { audit } from './audit.js';

const include = {
  machine: { select: { id: true, machineCode: true, name: true, status: true } },
  assignedTo: { select: { id: true, fullName: true } },
  approvedBy: { select: { fullName: true } },
} satisfies Prisma.MaintenanceWorkOrderInclude;

export async function listWorkOrders(
  db: Database,
  query: {
    skip: number;
    take: number;
    search?: string | undefined;
    status?: WorkOrderStatus | undefined;
    maintenanceType?: MaintenanceType | undefined;
    machineId?: string | undefined;
  },
) {
  const contains = { contains: query.search ?? '', mode: 'insensitive' as const };
  const where: Prisma.MaintenanceWorkOrderWhereInput = {
    ...(query.status && { status: query.status }),
    ...(query.maintenanceType && { maintenanceType: query.maintenanceType }),
    ...(query.machineId && { machineId: query.machineId }),
    ...(query.search && {
      OR: [
        { workOrderNumber: contains },
        { title: contains },
        { machine: { machineCode: contains } },
      ],
    }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.maintenanceWorkOrder.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { workOrderNumber: 'desc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.maintenanceWorkOrder.count({ where }),
  ]);
  return { rows, totalRecords };
}

export async function getWorkOrder(db: DbClient, id: string) {
  const order = await db.maintenanceWorkOrder.findUnique({
    where: { id },
    include: { ...include, downtime: { orderBy: { startTime: 'asc' } } },
  });
  if (!order) throw notFound('Work order');
  return order;
}

export function createWorkOrder(
  db: Database,
  actor: PermittedActor,
  input: {
    machineId: string;
    title: string;
    description: string;
    maintenanceType: MaintenanceType;
    scheduledDate?: Date | null | undefined;
  },
) {
  return transaction(db, async (tx) => {
    await requireUsable(tx, 'machines', input.machineId, 'machineId', 'Machine');
    const created = await tx.maintenanceWorkOrder.create({
      data: {
        workOrderNumber: await nextNumber(tx, 'WO'),
        machineId: input.machineId,
        title: input.title,
        description: input.description,
        maintenanceType: input.maintenanceType,
        scheduledDate: input.scheduledDate ?? null,
      },
      include,
    });
    await audit(tx, actor, 'CREATE', 'maintenance_work_order', created.id, created);
    return created;
  });
}

async function lockWorkOrder(tx: DbClient, id: string) {
  await lockRow(tx, 'maintenance_work_orders', id);
  const order = await tx.maintenanceWorkOrder.findUnique({ where: { id } });
  if (!order) throw notFound('Work order');
  return order;
}

/** Editing, assignment, approval and cancellation all go through one update. */
export function updateWorkOrder(
  db: Database,
  actor: PermittedActor,
  id: string,
  input: {
    title?: string | undefined;
    description?: string | undefined;
    maintenanceType?: MaintenanceType | undefined;
    scheduledDate?: Date | null | undefined;
    assignedToId?: string | null | undefined;
    status?: 'APPROVED' | 'CANCELLED' | undefined;
  },
) {
  return transaction(db, async (tx) => {
    const current = await lockWorkOrder(tx, id);
    requireStatus(current, ['OPEN', 'APPROVED', 'IN_PROGRESS'], 'change a work order');
    const { status, assignedToId, scheduledDate, ...content } = input;
    // Approval covers what was described, so that part is then fixed.
    if (current.status !== 'OPEN' && Object.values(content).some((value) => value !== undefined)) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        'Title, description and type can only change while the work order is open',
      );
    }
    if (status === 'APPROVED') requireStatus(current, ['OPEN'], 'approve a work order');
    if (status === 'CANCELLED') requireStatus(current, ['OPEN', 'APPROVED'], 'cancel a work order');
    if (current.status === 'IN_PROGRESS' && assignedToId === null) {
      throw invalid('assignedToId', 'Work in progress needs a technician');
    }
    if (assignedToId) {
      await requireUsable(tx, 'employees', assignedToId, 'assignedToId', 'Employee');
    }
    const updated = await tx.maintenanceWorkOrder.update({
      where: { id },
      data: {
        ...(content.title !== undefined && { title: content.title }),
        ...(content.description !== undefined && { description: content.description }),
        ...(content.maintenanceType && { maintenanceType: content.maintenanceType }),
        ...(scheduledDate !== undefined && { scheduledDate }),
        ...(assignedToId !== undefined && { assignedToId }),
        ...(status && { status }),
        ...(status === 'APPROVED' && { approvedById: actor.userId, approvedAt: new Date() }),
      },
      include,
    });
    await audit(tx, actor, status ?? 'UPDATE', 'maintenance_work_order', id, updated);
    return updated;
  });
}

/** Starting and completing change the work order only, never downtime or the machine. */
export function advanceWorkOrder(
  db: Database,
  actor: PermittedActor,
  id: string,
  step: 'start' | 'complete',
) {
  return transaction(db, async (tx) => {
    const found = await tx.maintenanceWorkOrder.findUnique({ where: { id } });
    if (!found) throw notFound('Work order');
    // Machine first, as in readiness verification, so the two cannot interleave.
    await lockRow(tx, 'machines', found.machineId);
    const current = await lockWorkOrder(tx, id);
    let data: Prisma.MaintenanceWorkOrderUpdateInput;
    if (step === 'start') {
      requireStatus(current, ['APPROVED'], 'start a work order');
      await requireUsable(tx, 'machines', current.machineId, 'machineId', 'Machine');
      if (!current.assignedToId) throw invalid('assignedToId', 'Assign a technician first');
      data = { status: 'IN_PROGRESS', startedAt: new Date() };
    } else {
      requireStatus(current, ['IN_PROGRESS'], 'complete a work order');
      data = { status: 'COMPLETED', completedAt: new Date() };
    }
    const updated = await tx.maintenanceWorkOrder.update({ where: { id }, data, include });
    await audit(tx, actor, step.toUpperCase(), 'maintenance_work_order', id, updated);
    return updated;
  });
}
