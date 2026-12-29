import type { CorrectiveActionStatus, Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../shared/db/prisma.js';
import {
  notFound,
  requireStatus,
  transaction,
  type PermittedActor,
} from '../../shared/db/workflow.js';
import { AppError } from '../../shared/errors/app-error.js';
import { invalid, lockRow, requireUsable } from '../master-data/references.js';
import { audit } from './audit.js';

const include = {
  assignedTo: { select: { id: true, fullName: true } },
  inspection: {
    select: { id: true, inspectionNumber: true, batch: { select: { batchNumber: true } } },
  },
} satisfies Prisma.CorrectiveActionInclude;

export async function listActions(
  db: Database,
  query: { skip: number; take: number; status?: CorrectiveActionStatus | undefined },
) {
  const where = query.status ? { status: query.status } : {};
  const [rows, totalRecords] = await db.$transaction([
    db.correctiveAction.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.correctiveAction.count({ where }),
  ]);
  return { rows, totalRecords };
}

export function createAction(
  db: Database,
  actor: PermittedActor,
  input: {
    inspectionId: string;
    description: string;
    assignedToId: string;
    dueDate?: Date | null | undefined;
  },
) {
  return transaction(db, async (tx) => {
    const inspection = await tx.qualityInspection.findUnique({
      where: { id: input.inspectionId },
    });
    if (!inspection || inspection.status === 'PENDING') {
      throw invalid('inspectionId', 'Choose a submitted inspection');
    }
    await requireUsable(tx, 'employees', input.assignedToId, 'assignedToId', 'Employee');
    const created = await tx.correctiveAction.create({
      data: {
        qualityInspectionId: input.inspectionId,
        description: input.description,
        assignedToId: input.assignedToId,
        dueDate: input.dueDate ?? null,
      },
      include,
    });
    await audit(tx, actor, 'CREATE', 'corrective_action', created.id, created);
    return created;
  });
}

const NEXT: Record<CorrectiveActionStatus, CorrectiveActionStatus[]> = {
  OPEN: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function updateAction(
  db: Database,
  actor: PermittedActor,
  id: string,
  input: {
    description?: string | undefined;
    assignedToId?: string | undefined;
    dueDate?: Date | null | undefined;
    status?: CorrectiveActionStatus | undefined;
  },
) {
  return transaction(db, async (tx) => {
    await lockRow(tx, 'corrective_actions', id);
    const current = await tx.correctiveAction.findUnique({ where: { id } });
    if (!current) throw notFound('Corrective action');
    requireStatus(current, ['OPEN', 'IN_PROGRESS'], 'change a corrective action');
    const { status, assignedToId, description, dueDate } = input;
    if (status && status !== current.status && !NEXT[current.status].includes(status)) {
      throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'That status change is not allowed');
    }
    if (assignedToId) {
      await requireUsable(tx, 'employees', assignedToId, 'assignedToId', 'Employee');
    }
    const updated = await tx.correctiveAction.update({
      where: { id },
      data: {
        ...(description !== undefined && { description }),
        ...(assignedToId && { assignedToId }),
        ...(dueDate !== undefined && { dueDate }),
        ...(status && { status }),
        ...(status === 'COMPLETED' && { completedAt: new Date() }),
      },
      include,
    });
    await audit(tx, actor, 'UPDATE', 'corrective_action', id, updated);
    return updated;
  });
}
