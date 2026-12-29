import type { InspectionStatus, Prisma } from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import {
  forbidden,
  nextNumber,
  notFound,
  requireStatus,
  transaction,
  type PermittedActor,
} from '../../shared/db/workflow.js';
import { AppError } from '../../shared/errors/app-error.js';
import {
  applyBalanceChanges,
  Decimal,
  findByKey,
  idempotencyConflict,
  lockIdempotencyKey,
  writeLedger,
  type Movement,
} from '../inventory/ledger.js';
import { invalid, lockRow, requireUsable } from '../master-data/references.js';
import { jakartaDate } from '../production/common.js';
import { audit } from './audit.js';

export interface InspectionValues {
  inspectedQuantity: string;
  passedQuantity: string;
  failedQuantity: string;
  reworkQuantity: string;
  inspectionDate?: Date | undefined;
  notes?: string | null | undefined;
  defects: {
    defectCategoryId: string;
    quantity: string;
    description?: string | null | undefined;
  }[];
}

export interface InspectionInput extends InspectionValues {
  batchId: string;
  reinspectionOfId?: string | undefined;
}

const person = { select: { id: true, fullName: true } } as const;

const include = {
  batch: {
    select: {
      id: true,
      batchNumber: true,
      quantityProduced: true,
      product: { select: { id: true, sku: true, name: true, unit: true } },
    },
  },
  productionOrder: { select: { id: true, orderNumber: true, outputWarehouseId: true } },
  inspector: person,
  reinspectionOf: { select: { id: true, inspectionNumber: true } },
  reinspections: {
    select: { id: true, inspectionNumber: true, status: true, inspectedQuantity: true },
    orderBy: { createdAt: 'asc' },
  },
  defects: {
    include: { category: { select: { id: true, name: true, severity: true } } },
    orderBy: { createdAt: 'asc' },
  },
  correctiveActions: { include: { assignedTo: person }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.QualityInspectionInclude;

const load = (tx: DbClient, id: string) =>
  tx.qualityInspection.findUniqueOrThrow({ where: { id }, include });

const zero = new Decimal(0);

const quantityMismatch = (status: 409 | 422, message: string, details?: object) =>
  new AppError(status, 'QUALITY_QUANTITY_MISMATCH', message, details);

/** Units repaired for one inspection, as the ledger records them. */
async function reworkCompleted(tx: DbClient, inspectionId: string): Promise<Decimal> {
  const { _sum } = await tx.inventoryTransaction.aggregate({
    where: { referenceType: 'QC_REWORK', referenceId: inspectionId },
    _sum: { quantity: true },
  });
  return _sum.quantity ?? zero;
}

/**
 * How many units of the batch an inspection may still disposition: output not
 * yet inspected, or repaired units of one inspection not yet reinspected.
 */
async function inspectable(tx: DbClient, batchId: string, reinspectionOfId: string | null) {
  const { _sum } = await tx.qualityInspection.aggregate({
    where: { batchId, reinspectionOfId, status: { not: 'PENDING' } },
    _sum: { inspectedQuantity: true },
  });
  const done = _sum.inspectedQuantity ?? zero;
  if (reinspectionOfId) return (await reworkCompleted(tx, reinspectionOfId)).minus(done);
  const batch = await tx.productionBatch.findUniqueOrThrow({ where: { id: batchId } });
  return batch.quantityProduced.minus(done);
}

export async function listInspections(
  db: Database,
  query: {
    skip: number;
    take: number;
    status?: InspectionStatus | undefined;
    batchId?: string | undefined;
    search?: string | undefined;
  },
) {
  const contains = query.search && { contains: query.search, mode: 'insensitive' as const };
  const where: Prisma.QualityInspectionWhereInput = {
    ...(query.status && { status: query.status }),
    ...(query.batchId && { batchId: query.batchId }),
    ...(contains && {
      OR: [{ inspectionNumber: contains }, { batch: { batchNumber: contains } }],
    }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.qualityInspection.findMany({
      where,
      include: { batch: include.batch, inspector: person },
      orderBy: [{ createdAt: 'desc' }, { inspectionNumber: 'desc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.qualityInspection.count({ where }),
  ]);
  return { rows, totalRecords };
}

export async function getInspection(db: DbClient, id: string) {
  const found = await db.qualityInspection.findUnique({ where: { id }, include });
  if (!found) throw notFound('Inspection');
  const submitted = found.status !== 'PENDING';
  const repaired = await reworkCompleted(db, id);
  return {
    ...found,
    /** Units still in REWORK for this inspection. */
    reworkRemaining: submitted ? found.reworkQuantity.minus(repaired) : zero,
    /** Repaired units waiting in QC_HOLD for reinspection. */
    awaitingReinspection: await inspectable(db, found.batchId, id),
    /** What a draft may disposition at most. */
    inspectable: submitted ? zero : await inspectable(db, found.batchId, found.reinspectionOfId),
  };
}

async function inspectorOf(tx: DbClient, actor: PermittedActor): Promise<string> {
  const user = await tx.user.findUniqueOrThrow({ where: { id: actor.userId } });
  if (!user.employeeId) {
    throw forbidden('Your account needs a linked employee record to inspect');
  }
  await requireUsable(tx, 'employees', user.employeeId, 'inspectorId', 'Employee');
  return user.employeeId;
}

async function checkValues(tx: DbClient, values: InspectionValues): Promise<void> {
  const inspected = new Decimal(values.inspectedQuantity);
  const parts = new Decimal(values.passedQuantity)
    .plus(values.failedQuantity)
    .plus(values.reworkQuantity);
  if (!inspected.greaterThan(0) || !inspected.equals(parts)) {
    throw quantityMismatch(422, 'Inspected must equal passed plus failed plus rework');
  }
  for (const [index, defect] of values.defects.entries()) {
    await requireUsable(
      tx,
      'defect_categories',
      defect.defectCategoryId,
      `defects.${index}.defectCategoryId`,
      'Defect category',
    );
  }
}

const data = (values: InspectionValues & { inspectionDate?: Date | undefined }) => ({
  inspectedQuantity: values.inspectedQuantity,
  passedQuantity: values.passedQuantity,
  failedQuantity: values.failedQuantity,
  reworkQuantity: values.reworkQuantity,
  inspectionDate: values.inspectionDate ?? jakartaDate(),
  notes: values.notes ?? null,
});

const defectRows = (values: InspectionValues) =>
  values.defects.map(({ description, ...defect }) => ({
    ...defect,
    description: description ?? null,
  }));

export function createInspection(
  db: Database,
  actor: PermittedActor,
  input: InspectionInput,
  number?: string,
) {
  return transaction(db, async (tx) => {
    const inspectorId = await inspectorOf(tx, actor);
    const { batchId, reinspectionOfId, ...values } = input;
    const batch = await tx.productionBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw invalid('batchId', 'Batch not found');
    if (reinspectionOfId) {
      const prior = await tx.qualityInspection.findUnique({ where: { id: reinspectionOfId } });
      if (!prior || prior.batchId !== batchId || prior.status === 'PENDING') {
        throw invalid('reinspectionOfId', 'Choose a submitted inspection of this batch');
      }
    }
    await checkValues(tx, values);
    const created = await tx.qualityInspection.create({
      data: {
        ...data(values),
        inspectionNumber: number ?? (await nextNumber(tx, 'QC')),
        batchId,
        productionOrderId: batch.productionOrderId,
        inspectorId,
        reinspectionOfId: reinspectionOfId ?? null,
        sourceInventoryStatus: reinspectionOfId ? 'QC_HOLD' : 'WORK_IN_PROGRESS',
        defects: { create: defectRows(values) },
      },
    });
    const result = await load(tx, created.id);
    await audit(tx, actor, 'CREATE', 'quality_inspection', created.id, result);
    return result;
  });
}

/** Every change to what a batch holds takes the batch lock first. */
async function lockInspection(tx: DbClient, id: string) {
  const found = await tx.qualityInspection.findUnique({ where: { id } });
  if (!found) throw notFound('Inspection');
  await lockRow(tx, 'production_batches', found.batchId);
  await lockRow(tx, 'quality_inspections', id);
  return load(tx, id);
}

export function updateInspection(
  db: Database,
  actor: PermittedActor,
  id: string,
  values: InspectionValues,
) {
  return transaction(db, async (tx) => {
    const current = await lockInspection(tx, id);
    requireStatus(current, ['PENDING'], 'edit a submitted inspection');
    await checkValues(tx, values);
    await tx.qualityInspection.update({
      where: { id },
      data: {
        ...data({ ...values, inspectionDate: values.inspectionDate ?? current.inspectionDate }),
        inspectorId: await inspectorOf(tx, actor),
        defects: { deleteMany: {}, create: defectRows(values) },
      },
    });
    const result = await load(tx, id);
    await audit(tx, actor, 'UPDATE', 'quality_inspection', id, result);
    return result;
  });
}

function outcome(passed: Decimal, failed: Decimal, rework: Decimal): InspectionStatus {
  if ([passed, failed, rework].filter((q) => q.greaterThan(0)).length > 1) {
    return 'PARTIALLY_PASSED';
  }
  if (passed.greaterThan(0)) return 'PASSED';
  return failed.greaterThan(0) ? 'FAILED' : 'REWORK_REQUIRED';
}

async function stockOf(tx: DbClient, productId: string, warehouseId: string) {
  const item = await tx.inventoryItem.findUniqueOrThrow({ where: { productId } });
  return { inventoryItemId: item.id, warehouseId };
}

async function reclassify(
  tx: DbClient,
  actor: PermittedActor,
  moves: Movement[],
  idempotencyKey: string | null,
  occurredAt?: Date,
) {
  await applyBalanceChanges(
    tx,
    moves.flatMap(({ inventoryItemId, warehouseId, quantity, fromStatus, toStatus }) => [
      { inventoryItemId, warehouseId, status: fromStatus!, onHand: quantity.negated() },
      { inventoryItemId, warehouseId, status: toStatus!, onHand: quantity },
    ]),
  );
  await writeLedger(tx, actor, moves, idempotencyKey, occurredAt);
}

const movement = {
  transactionType: 'STATUS_RECLASSIFICATION',
  transferGroupId: null,
  notes: null,
} as const;

/**
 * Releases the inspected quantity to its new status. Submitting a submitted
 * inspection returns it unchanged, so a retry moves nothing.
 */
export function submitInspection(
  db: Database,
  actor: PermittedActor,
  id: string,
  options: { expectedUpdatedAt?: string | undefined; occurredAt?: Date } = {},
) {
  const { expectedUpdatedAt, occurredAt } = options;
  return transaction(db, async (tx) => {
    const current = await lockInspection(tx, id);
    if (current.status !== 'PENDING') return current;
    // Stock must move by the figures the submitter saw.
    if (expectedUpdatedAt && Date.parse(expectedUpdatedAt) !== current.updatedAt.getTime()) {
      throw new AppError(
        409,
        'INVENTORY_STATUS_CONFLICT',
        'The inspection changed since you opened it. Review it and submit again.',
      );
    }

    const { passedQuantity, failedQuantity, reworkQuantity, inspectedQuantity } = current;
    const available = await inspectable(tx, current.batchId, current.reinspectionOfId);
    if (inspectedQuantity.greaterThan(available)) {
      throw quantityMismatch(409, `Only ${available.toString()} can still be inspected`, {
        available: available.toString(),
      });
    }
    const stock = await stockOf(
      tx,
      current.batch.product.id,
      current.productionOrder.outputWarehouseId,
    );
    const moves = (
      [
        ['AVAILABLE', passedQuantity],
        ['QUARANTINED', failedQuantity],
        ['REWORK', reworkQuantity],
      ] as const
    )
      .filter(([, quantity]) => quantity.greaterThan(0))
      .map(([toStatus, quantity]) => ({
        ...movement,
        ...stock,
        quantity,
        fromStatus: current.sourceInventoryStatus,
        toStatus,
        referenceType: 'QC_INSPECTION',
        referenceId: id,
      }));
    await reclassify(tx, actor, moves, null, occurredAt);
    await tx.qualityInspection.update({
      where: { id },
      data: {
        status: outcome(passedQuantity, failedQuantity, reworkQuantity),
        submittedAt: occurredAt ?? new Date(),
      },
    });
    const result = await load(tx, id);
    await audit(tx, actor, 'SUBMIT', 'quality_inspection', id, result);
    return result;
  });
}

/** Moves repaired units from REWORK to QC_HOLD, ready for reinspection. */
export function completeRework(
  db: Database,
  actor: PermittedActor,
  id: string,
  input: { quantity: string; idempotencyKey: string },
  occurredAt?: Date,
) {
  return transaction(db, async (tx) => {
    const current = await lockInspection(tx, id);
    const quantity = new Decimal(input.quantity);
    await lockIdempotencyKey(tx, input.idempotencyKey);
    const stored = await findByKey(tx, input.idempotencyKey);
    if (stored) {
      const [row] = stored;
      if (
        row!.referenceType !== 'QC_REWORK' ||
        row!.referenceId !== id ||
        row!.createdById !== actor.userId ||
        !row!.quantity.equals(quantity)
      ) {
        throw idempotencyConflict();
      }
      return { inspection: current, replayed: true };
    }
    if (current.status === 'PENDING') {
      throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Submit the inspection first');
    }
    const remaining = current.reworkQuantity.minus(await reworkCompleted(tx, id));
    if (quantity.greaterThan(remaining)) {
      throw quantityMismatch(409, `Only ${remaining.toString()} remains in rework`, {
        available: remaining.toString(),
      });
    }
    const stock = await stockOf(
      tx,
      current.batch.product.id,
      current.productionOrder.outputWarehouseId,
    );
    await reclassify(
      tx,
      actor,
      [
        {
          ...movement,
          ...stock,
          quantity,
          fromStatus: 'REWORK',
          toStatus: 'QC_HOLD',
          referenceType: 'QC_REWORK',
          referenceId: id,
        },
      ],
      input.idempotencyKey,
      occurredAt,
    );
    await audit(tx, actor, 'COMPLETE_REWORK', 'quality_inspection', id, {
      quantity: quantity.toString(),
    });
    return { inspection: current, replayed: false };
  });
}
