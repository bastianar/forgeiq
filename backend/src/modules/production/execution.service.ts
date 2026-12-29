import { randomUUID } from 'node:crypto';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import {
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
} from '../inventory/ledger.js';
import { consumeReservation } from '../inventory/reservation.service.js';
import { invalid, requireUsable } from '../master-data/references.js';
import { audit, jakartaDate } from './common.js';
import { lockOrder } from './order.service.js';

export interface ResultInput {
  productionLineScheduleId: string;
  producedQuantity: string;
  batchId?: string | undefined;
  productionDate?: Date | undefined;
  notes?: string | null | undefined;
  idempotencyKey: string;
}

export interface ConsumptionInput {
  materialId: string;
  warehouseId: string;
  quantity: string;
  idempotencyKey: string;
}

const resultInclude = { batch: { select: { id: true, batchNumber: true } } } as const;
const consumptionInclude = {
  material: { select: { id: true, materialCode: true, name: true, unit: true } },
} as const;

export async function listResults(db: Database, orderId: string) {
  await requireOrder(db, orderId);
  return db.productionResult.findMany({
    where: { productionOrderId: orderId },
    include: resultInclude,
    orderBy: { createdAt: 'asc' },
  });
}

export async function listConsumptions(db: Database, orderId: string) {
  await requireOrder(db, orderId);
  return db.materialConsumption.findMany({
    where: { productionOrderId: orderId },
    include: consumptionInclude,
    orderBy: { createdAt: 'asc' },
  });
}

async function requireOrder(db: DbClient, id: string): Promise<void> {
  if (!(await db.productionOrder.findUnique({ where: { id }, select: { id: true } }))) {
    throw notFound('Production order');
  }
}

export async function getBatch(db: Database, id: string) {
  const batch = await db.productionBatch.findUnique({
    where: { id },
    include: {
      product: { select: { id: true, sku: true, name: true, unit: true } },
      productionOrder: { select: { id: true, orderNumber: true, status: true } },
      results: {
        orderBy: { createdAt: 'asc' },
        include: {
          schedule: { select: { workDate: true, shift: { select: { name: true } } } },
          employee: { select: { id: true, fullName: true } },
        },
      },
    },
  });
  if (!batch) throw notFound('Production batch');
  return batch;
}

/**
 * Posts output to the product's WORK_IN_PROGRESS stock in the order's output
 * warehouse. It becomes usable only through quality control.
 */
export function recordResult(
  db: Database,
  actor: PermittedActor,
  orderId: string,
  input: ResultInput,
  occurredAt?: Date,
) {
  return transaction(db, async (tx) => {
    const order = await lockOrder(tx, orderId);
    const quantity = new Decimal(input.producedQuantity);
    await lockIdempotencyKey(tx, input.idempotencyKey);
    const stored = await findByKey(tx, input.idempotencyKey);
    if (stored) {
      const previous = await tx.productionResult.findUnique({
        where: { inventoryTransactionId: stored[0]!.id },
        include: resultInclude,
      });
      if (
        !previous ||
        previous.productionOrderId !== orderId ||
        previous.productionLineScheduleId !== input.productionLineScheduleId ||
        !previous.producedQuantity.equals(quantity) ||
        stored[0]!.createdById !== actor.userId ||
        previous.notes !== (input.notes ?? null) ||
        (input.batchId && previous.batchId !== input.batchId) ||
        (input.productionDate &&
          previous.productionDate.getTime() !== input.productionDate.getTime())
      ) {
        throw idempotencyConflict();
      }
      return { result: previous, replayed: true };
    }

    requireStatus(order, ['IN_PROGRESS'], 'record output');
    if (
      !order.allocations.some((a) => a.productionLineScheduleId === input.productionLineScheduleId)
    ) {
      throw invalid('productionLineScheduleId', 'This schedule is not allocated to the order');
    }
    const produced = await tx.productionResult.aggregate({
      where: { productionOrderId: orderId },
      _sum: { producedQuantity: true },
    });
    const remaining = order.targetQuantity.minus(produced._sum.producedQuantity ?? 0);
    if (quantity.greaterThan(remaining)) {
      throw invalid('producedQuantity', `Only ${remaining.toString()} of the target remains`);
    }
    await requireUsable(
      tx,
      'warehouses',
      order.outputWarehouseId,
      'outputWarehouseId',
      'Warehouse',
    );

    const today = jakartaDate(occurredAt);
    const productionDate = input.productionDate ?? today;
    if (productionDate > today || productionDate < jakartaDate(order.actualStartAt!)) {
      throw invalid('productionDate', 'Choose a date from the start of production up to today');
    }
    let batchId = input.batchId;
    if (batchId) {
      const batch = await tx.productionBatch.findUnique({ where: { id: batchId } });
      if (!batch || batch.productionOrderId !== orderId) {
        throw invalid('batchId', 'This batch belongs to another order');
      }
      await tx.productionBatch.update({
        where: { id: batchId },
        data: { quantityProduced: batch.quantityProduced.plus(quantity) },
      });
    } else {
      const batch = await tx.productionBatch.create({
        data: {
          batchNumber: await nextNumber(tx, 'BATCH'),
          productionOrderId: orderId,
          productId: order.productId,
          quantityProduced: quantity,
          productionDate,
        },
      });
      batchId = batch.id;
    }

    const item = await tx.inventoryItem.findUniqueOrThrow({
      where: { productId: order.productId },
    });
    const resultId = randomUUID();
    await applyBalanceChanges(tx, [
      {
        inventoryItemId: item.id,
        warehouseId: order.outputWarehouseId,
        status: 'WORK_IN_PROGRESS',
        onHand: quantity,
      },
    ]);
    const [movement] = await writeLedger(
      tx,
      actor,
      [
        {
          transactionType: 'PRODUCTION_OUTPUT',
          inventoryItemId: item.id,
          warehouseId: order.outputWarehouseId,
          quantity,
          fromStatus: null,
          toStatus: 'WORK_IN_PROGRESS',
          referenceType: 'PRODUCTION_RESULT',
          referenceId: resultId,
          transferGroupId: null,
          notes: null,
        },
      ],
      input.idempotencyKey,
      occurredAt,
    );
    const user = await tx.user.findUniqueOrThrow({ where: { id: actor.userId } });
    const result = await tx.productionResult.create({
      data: {
        id: resultId,
        productionOrderId: orderId,
        batchId,
        productionLineScheduleId: input.productionLineScheduleId,
        employeeId: user.employeeId,
        producedQuantity: quantity,
        inventoryTransactionId: movement!.id,
        productionDate,
        notes: input.notes ?? null,
        ...(occurredAt && { createdAt: occurredAt }),
      },
      include: resultInclude,
    });
    await audit(tx, actor, 'RECORD_OUTPUT', 'production_order', orderId, result);
    return { result, replayed: false };
  });
}

/** Issues reserved material: on-hand and the reservation fall together. */
export function recordConsumption(
  db: Database,
  actor: PermittedActor,
  orderId: string,
  input: ConsumptionInput,
  occurredAt?: Date,
) {
  return transaction(db, async (tx) => {
    const order = await lockOrder(tx, orderId);
    const quantity = new Decimal(input.quantity);
    await lockIdempotencyKey(tx, input.idempotencyKey);
    const stored = await findByKey(tx, input.idempotencyKey);
    if (stored) {
      const previous = await tx.materialConsumption.findUnique({
        where: { inventoryTransactionId: stored[0]!.id },
        include: consumptionInclude,
      });
      if (
        !previous ||
        previous.productionOrderId !== orderId ||
        previous.materialId !== input.materialId ||
        stored[0]!.warehouseId !== input.warehouseId ||
        stored[0]!.createdById !== actor.userId ||
        !previous.quantityConsumed.equals(quantity)
      ) {
        throw idempotencyConflict();
      }
      return { consumption: previous, replayed: true };
    }

    requireStatus(order, ['IN_PROGRESS'], 'consume material');
    const reservation = await tx.inventoryReservation.findFirst({
      where: {
        productionOrderId: orderId,
        warehouseId: input.warehouseId,
        item: { materialId: input.materialId },
      },
    });
    if (!reservation) {
      throw new AppError(
        409,
        'INSUFFICIENT_STOCK',
        'This material is not reserved in that warehouse for the order',
      );
    }
    const consumptionId = randomUUID();
    const { transaction: movement } = await consumeReservation(tx, actor, {
      reservationId: reservation.id,
      quantity: input.quantity,
      idempotencyKey: input.idempotencyKey,
      referenceId: consumptionId,
      occurredAt,
    });
    const consumption = await tx.materialConsumption.create({
      data: {
        id: consumptionId,
        productionOrderId: orderId,
        materialId: input.materialId,
        quantityConsumed: quantity,
        inventoryTransactionId: movement.id,
        ...(occurredAt && { createdAt: occurredAt }),
      },
      include: consumptionInclude,
    });
    await audit(tx, actor, 'CONSUME_MATERIAL', 'production_order', orderId, consumption);
    return { consumption, replayed: false };
  });
}
