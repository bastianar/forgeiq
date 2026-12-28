import type { Prisma } from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { applyBalanceChanges, Decimal, writeLedger } from '../inventory/ledger.js';
import { invalid, requireUsable } from '../master-data/references.js';
import {
  audit,
  materialInfo,
  nextNumber,
  notFound,
  requireStatus,
  transaction,
  userName,
  type ProcurementActor,
} from './common.js';
import { lockOrder } from './order.service.js';

export interface ReceiptLine {
  purchaseOrderItemId: string;
  receivedQuantity: string;
  acceptedQuantity: string;
  rejectedQuantity: string;
}

export interface ReceiptInput {
  purchaseOrderId: string;
  warehouseId: string;
  items: ReceiptLine[];
}

const include = {
  purchaseOrder: {
    select: { id: true, poNumber: true, status: true, supplier: { select: { name: true } } },
  },
  warehouse: { select: { id: true, warehouseCode: true, name: true } },
  receivedBy: userName,
  items: {
    include: { purchaseOrderItem: { select: { material: materialInfo, orderedQuantity: true } } },
    orderBy: { purchaseOrderItem: { material: { materialCode: 'asc' } } },
  },
} satisfies Prisma.GoodsReceiptInclude;

const load = (tx: DbClient, id: string) =>
  tx.goodsReceipt.findUniqueOrThrow({ where: { id }, include });

export async function listReceipts(
  db: Database,
  query: {
    skip: number;
    take: number;
    status?: Prisma.GoodsReceiptWhereInput['status'];
    search?: string | undefined;
  },
) {
  const contains = query.search && { contains: query.search, mode: 'insensitive' as const };
  const where: Prisma.GoodsReceiptWhereInput = {
    ...(query.status && { status: query.status }),
    ...(contains && {
      OR: [{ receiptNumber: contains }, { purchaseOrder: { poNumber: contains } }],
    }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.goodsReceipt.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { receiptNumber: 'desc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.goodsReceipt.count({ where }),
  ]);
  return { rows, totalRecords };
}

export async function getReceipt(db: Database, id: string) {
  const found = await db.goodsReceipt.findUnique({ where: { id }, include });
  if (!found) throw notFound('Goods receipt');
  return found;
}

type Order = Awaited<ReturnType<typeof lockOrder>>;

/** Rejects quantities that do not add up or exceed what the order still expects. */
function checkLines(
  order: Order,
  lines: {
    purchaseOrderItemId: string;
    receivedQuantity: Decimal | string;
    acceptedQuantity: Decimal | string;
    rejectedQuantity: Decimal | string;
  }[],
): void {
  if (new Set(lines.map((line) => line.purchaseOrderItemId)).size !== lines.length) {
    throw invalid('items', 'Each order line can appear only once');
  }
  for (const line of lines) {
    const item = order.items.find((candidate) => candidate.id === line.purchaseOrderItemId);
    if (!item) throw invalid('items', 'A line does not belong to this purchase order');
    const received = new Decimal(line.receivedQuantity);
    if (!received.equals(new Decimal(line.acceptedQuantity).plus(line.rejectedQuantity))) {
      throw invalid('items', 'Accepted plus rejected must equal the received quantity');
    }
    const remaining = item.orderedQuantity.minus(item.receivedQuantity);
    if (received.greaterThan(remaining)) {
      throw new AppError(
        409,
        'PURCHASE_ORDER_LIMIT_EXCEEDED',
        'The quantity is more than the order still expects',
        { received: received.toString(), remaining: remaining.toString() },
      );
    }
  }
}

export function createReceipt(
  db: Database,
  actor: ProcurementActor,
  input: ReceiptInput,
  number?: string,
) {
  return transaction(db, async (tx) => {
    const order = await lockOrder(tx, input.purchaseOrderId);
    requireStatus(order, ['SENT', 'PARTIALLY_RECEIVED'], 'receive goods for an order');
    if (order.receipts.some((receipt) => receipt.status === 'DRAFT')) {
      throw new AppError(
        409,
        'DUPLICATE_RESOURCE',
        'This order already has a draft receipt. Confirm or cancel it first.',
      );
    }
    await requireUsable(tx, 'warehouses', input.warehouseId, 'warehouseId', 'Warehouse');
    checkLines(order, input.items);
    const created = await tx.goodsReceipt.create({
      data: {
        receiptNumber: number ?? (await nextNumber(tx, 'GR')),
        purchaseOrderId: input.purchaseOrderId,
        warehouseId: input.warehouseId,
        receivedById: actor.userId,
        items: { create: input.items },
      },
    });
    const result = await load(tx, created.id);
    await audit(tx, actor, 'CREATE', 'goods_receipt', created.id, result);
    return result;
  });
}

/** Locks the order, then reads the receipt, so its status cannot change underneath. */
async function lockReceipt(tx: DbClient, id: string) {
  const found = await tx.goodsReceipt.findUnique({ where: { id } });
  if (!found) throw notFound('Goods receipt');
  const order = await lockOrder(tx, found.purchaseOrderId);
  const receipt = await tx.goodsReceipt.findUniqueOrThrow({
    where: { id },
    include: { items: true },
  });
  return { order, receipt };
}

export function cancelReceipt(db: Database, actor: ProcurementActor, id: string) {
  return transaction(db, async (tx) => {
    const { receipt } = await lockReceipt(tx, id);
    requireStatus(receipt, ['DRAFT'], 'cancel a goods receipt');
    await tx.goodsReceipt.update({ where: { id }, data: { status: 'CANCELLED' } });
    await audit(tx, actor, 'CANCEL', 'goods_receipt', id, { to: 'CANCELLED' });
    return load(tx, id);
  });
}

/**
 * Accepted quantities enter AVAILABLE stock; order totals, ledger, balances and
 * statuses commit together. Confirming again changes nothing.
 */
export function confirmReceipt(
  db: Database,
  actor: ProcurementActor,
  id: string,
  occurredAt?: Date,
) {
  return transaction(db, async (tx) => {
    const { order, receipt } = await lockReceipt(tx, id);
    if (receipt.status === 'CONFIRMED') return { receipt: await load(tx, id), replayed: true };
    requireStatus(receipt, ['DRAFT'], 'confirm a goods receipt');
    requireStatus(order, ['SENT', 'PARTIALLY_RECEIVED'], 'receive goods for an order');
    if (receipt.items.length === 0) throw invalid('items', 'The receipt has no lines');
    checkLines(order, receipt.items);

    const accepted = receipt.items
      .filter((line) => line.acceptedQuantity.greaterThan(0))
      .map((line) => ({
        line,
        materialId: order.items.find((item) => item.id === line.purchaseOrderItemId)!.materialId,
      }))
      .sort((a, b) => a.materialId.localeCompare(b.materialId));
    if (accepted.length > 0) {
      await requireUsable(tx, 'warehouses', receipt.warehouseId, 'warehouseId', 'Warehouse');
    }
    const movements = [];
    for (const { line, materialId } of accepted) {
      await requireUsable(tx, 'materials', materialId, 'items', 'Material');
      const item = await tx.inventoryItem.findUniqueOrThrow({ where: { materialId } });
      movements.push({
        lineId: line.id,
        movement: {
          transactionType: 'GOODS_RECEIPT' as const,
          inventoryItemId: item.id,
          warehouseId: receipt.warehouseId,
          quantity: line.acceptedQuantity,
          fromStatus: null,
          toStatus: 'AVAILABLE' as const,
          referenceType: 'GOODS_RECEIPT',
          referenceId: id,
          transferGroupId: null,
          notes: null,
        },
      });
    }
    await applyBalanceChanges(
      tx,
      movements.map(({ movement }) => ({
        inventoryItemId: movement.inventoryItemId,
        warehouseId: movement.warehouseId,
        status: 'AVAILABLE',
        onHand: movement.quantity,
      })),
    );
    for (const { lineId, movement } of movements) {
      const [row] = await writeLedger(tx, actor, [movement], null, occurredAt);
      await tx.goodsReceiptItem.update({
        where: { id: lineId },
        data: { inventoryTransactionId: row!.id },
      });
    }

    let complete = true;
    for (const item of order.items) {
      const line = receipt.items.find((candidate) => candidate.purchaseOrderItemId === item.id);
      const received = item.receivedQuantity.plus(line?.receivedQuantity ?? 0);
      if (received.lessThan(item.orderedQuantity)) complete = false;
      if (!line) continue;
      await tx.purchaseOrderItem.update({
        where: { id: item.id },
        data: {
          receivedQuantity: received,
          acceptedQuantity: item.acceptedQuantity.plus(line.acceptedQuantity),
          rejectedQuantity: item.rejectedQuantity.plus(line.rejectedQuantity),
        },
      });
    }
    await tx.purchaseOrder.update({
      where: { id: order.id },
      data: { status: complete ? 'COMPLETED' : 'PARTIALLY_RECEIVED' },
    });
    await tx.goodsReceipt.update({
      where: { id },
      data: { status: 'CONFIRMED', receivedAt: occurredAt ?? new Date() },
    });
    const result = await load(tx, id);
    await audit(tx, actor, 'CONFIRM', 'goods_receipt', id, result);
    return { receipt: result, replayed: false };
  });
}
