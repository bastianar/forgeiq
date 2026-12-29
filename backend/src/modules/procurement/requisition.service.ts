import type { Prisma } from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { invalid, lockRow, requireUsable } from '../master-data/references.js';
import {
  assertNotAuthor,
  audit,
  can,
  forbidden,
  materialInfo,
  nextNumber,
  notFound,
  requireStatus,
  transaction,
  userName,
  type ProcurementActor,
} from './common.js';

export interface RequisitionLine {
  materialId: string;
  requestedQuantity: string;
  notes?: string | null | undefined;
}

export interface RequisitionInput {
  notes?: string | null | undefined;
  items: RequisitionLine[];
}

const include = {
  requestedBy: userName,
  approvedBy: userName,
  department: { select: { id: true, name: true } },
  items: { include: { material: materialInfo }, orderBy: { material: { materialCode: 'asc' } } },
  purchaseOrder: { select: { id: true, poNumber: true, status: true } },
} satisfies Prisma.PurchaseRequisitionInclude;

const load = (tx: DbClient, id: string) =>
  tx.purchaseRequisition.findUniqueOrThrow({ where: { id }, include });

/** `procurement.read` sees everything; a requester sees only their own. */
function visible(actor: ProcurementActor): Prisma.PurchaseRequisitionWhereInput {
  if (can(actor, 'procurement.read')) return {};
  if (can(actor, 'procurement.request')) return { requestedById: actor.userId };
  throw forbidden();
}

export async function listRequisitions(
  db: Database,
  actor: ProcurementActor,
  query: {
    skip: number;
    take: number;
    status?: Prisma.PurchaseRequisitionWhereInput['status'];
    search?: string | undefined;
    /** Approved and without a purchase order yet. */
    orderable?: boolean | undefined;
  },
) {
  const where: Prisma.PurchaseRequisitionWhereInput = {
    AND: [
      visible(actor),
      query.status ? { status: query.status } : {},
      query.search ? { requisitionNumber: { contains: query.search, mode: 'insensitive' } } : {},
      query.orderable ? { status: 'APPROVED', purchaseOrder: null } : {},
    ],
  };
  const [rows, totalRecords] = await db.$transaction([
    db.purchaseRequisition.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { requisitionNumber: 'desc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.purchaseRequisition.count({ where }),
  ]);
  return { rows, totalRecords };
}

export async function getRequisition(db: Database, actor: ProcurementActor, id: string) {
  const found = await db.purchaseRequisition.findFirst({
    where: { AND: [{ id }, visible(actor)] },
    include,
  });
  if (!found) throw notFound('Purchase requisition');
  return found;
}

async function checkLines(tx: DbClient, lines: { materialId: string }[]): Promise<void> {
  if (new Set(lines.map((line) => line.materialId)).size !== lines.length) {
    throw invalid('items', 'Each material can appear only once');
  }
  // A fixed order, so two writers cannot deadlock on the material locks.
  for (const materialId of lines.map((line) => line.materialId).sort()) {
    await requireUsable(tx, 'materials', materialId, 'items', 'Material');
  }
}

const lineData = (lines: RequisitionLine[]) =>
  lines.map(({ materialId, requestedQuantity, notes }) => ({
    materialId,
    requestedQuantity,
    notes: notes ?? null,
  }));

/** Requester and department come from the signed-in account, never from the client. */
export function createRequisition(
  db: Database,
  actor: ProcurementActor,
  input: RequisitionInput,
  number?: string,
) {
  return transaction(db, async (tx) => {
    const user = await tx.user.findUniqueOrThrow({
      where: { id: actor.userId },
      include: { employee: true },
    });
    const employee = user.employee;
    if (!employee || employee.deletedAt || employee.employmentStatus !== 'ACTIVE') {
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        'Your account must be linked to an active employee to request materials',
      );
    }
    await checkLines(tx, input.items);
    const created = await tx.purchaseRequisition.create({
      data: {
        requisitionNumber: number ?? (await nextNumber(tx, 'PR')),
        requestedById: actor.userId,
        departmentId: employee.departmentId,
        notes: input.notes ?? null,
        items: { create: lineData(input.items) },
      },
    });
    const result = await load(tx, created.id);
    await audit(tx, actor, 'CREATE', 'purchase_requisition', created.id, result);
    return result;
  });
}

/** Locks the requisition; hidden records are reported as missing. */
async function locked(tx: DbClient, actor: ProcurementActor, id: string) {
  await lockRow(tx, 'purchase_requisitions', id);
  const found = await tx.purchaseRequisition.findUnique({ where: { id }, include });
  const own = found?.requestedById === actor.userId;
  if (!found || (!own && !can(actor, 'procurement.read') && !can(actor, 'procurement.update'))) {
    throw notFound('Purchase requisition');
  }
  return found;
}

/** The owner with `procurement.request`, or Procurement Staff with `procurement.update`. */
function assertManages(actor: ProcurementActor, record: { requestedById: string }): void {
  const owner = record.requestedById === actor.userId && can(actor, 'procurement.request');
  if (!owner && !can(actor, 'procurement.update')) throw forbidden();
}

export function updateRequisition(
  db: Database,
  actor: ProcurementActor,
  id: string,
  input: { [K in keyof RequisitionInput]?: RequisitionInput[K] | undefined },
) {
  return transaction(db, async (tx) => {
    const current = await locked(tx, actor, id);
    assertManages(actor, current);
    requireStatus(current, ['DRAFT'], 'edit a requisition');
    if (input.items) await checkLines(tx, input.items);
    await tx.purchaseRequisition.update({
      where: { id },
      data: {
        updatedAt: new Date(),
        ...(input.notes !== undefined && { notes: input.notes }),
        ...(input.items && { items: { deleteMany: {}, create: lineData(input.items) } }),
      },
    });
    const result = await load(tx, id);
    await audit(tx, actor, 'UPDATE', 'purchase_requisition', id, result);
    return result;
  });
}

export type RequisitionAction = 'submit' | 'approve' | 'reject' | 'cancel';

export function actOnRequisition(
  db: Database,
  actor: ProcurementActor,
  id: string,
  action: RequisitionAction,
) {
  return transaction(db, async (tx) => {
    const current = await locked(tx, actor, id);
    const deciding = action === 'approve' || action === 'reject';
    if (deciding) {
      if (!can(actor, 'procurement.approve')) throw forbidden();
      if (current.requestedById === actor.userId) {
        throw forbidden('You cannot approve or reject your own requisition');
      }
      requireStatus(current, ['PENDING_APPROVAL'], `${action} a requisition`);
      await assertNotAuthor(tx, actor, 'purchase_requisition', id);
    } else {
      assertManages(actor, current);
      requireStatus(current, ['DRAFT'], `${action} a requisition`);
    }
    if (action === 'submit') await checkLines(tx, current.items);

    const data: Prisma.PurchaseRequisitionUncheckedUpdateInput = {
      submit: { status: 'PENDING_APPROVAL' as const, submittedAt: new Date() },
      approve: { status: 'APPROVED' as const, approvedById: actor.userId, approvedAt: new Date() },
      reject: { status: 'REJECTED' as const },
      cancel: { status: 'CANCELLED' as const },
    }[action];
    await tx.purchaseRequisition.update({ where: { id }, data });
    const result = await load(tx, id);
    await audit(tx, actor, action.toUpperCase(), 'purchase_requisition', id, {
      from: current.status,
      to: result.status,
    });
    return result;
  });
}
