import { randomUUID } from 'node:crypto';
import type { InventoryStatus, InventoryTransaction } from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { invalid, requireUsable } from '../master-data/references.js';
import {
  applyBalanceChanges,
  auditInventory,
  Decimal,
  findByKey,
  idempotencyConflict,
  lockIdempotencyKey,
  mapBusy,
  TRANSACTION_LIMITS,
  writeLedger,
  type Actor,
  type BalanceChange,
  type Movement,
} from './ledger.js';

interface Common {
  itemId: string;
  quantity: string;
  idempotencyKey: string;
  notes?: string | null | undefined;
  referenceType?: string | undefined;
  referenceId?: string | undefined;
  /** Only the demo seed backdates entries. */
  occurredAt?: Date;
}

export type StockOperation = Common &
  (
    | { kind: 'stock-in' | 'stock-out'; warehouseId: string }
    | {
        kind: 'adjustment';
        warehouseId: string;
        direction: 'IN' | 'OUT';
        status: InventoryStatus;
      }
    | {
        kind: 'transfer';
        fromWarehouseId: string;
        toWarehouseId: string;
        status: InventoryStatus;
      }
    | {
        kind: 'reclassification';
        warehouseId: string;
        fromStatus: InventoryStatus;
        toStatus: InventoryStatus;
      }
  );

export interface StockResult {
  transactions: InventoryTransaction[];
  /** True when the key had already been processed and nothing moved. */
  replayed: boolean;
}

const PRODUCTION_STATUSES: InventoryStatus[] = ['WORK_IN_PROGRESS', 'QC_HOLD', 'REWORK'];

/** The ledger rows an operation produces. Balances follow from them. */
function plan(operation: StockOperation): Movement[] {
  const base = {
    inventoryItemId: operation.itemId,
    quantity: new Decimal(operation.quantity),
    referenceType: operation.referenceType ?? 'MANUAL',
    referenceId: operation.referenceId ?? null,
    notes: operation.notes ?? null,
    transferGroupId: null,
    fromStatus: null,
    toStatus: null,
  };
  switch (operation.kind) {
    case 'stock-in':
      return [
        {
          ...base,
          transactionType: 'STOCK_IN',
          warehouseId: operation.warehouseId,
          toStatus: 'AVAILABLE',
        },
      ];
    case 'stock-out':
      return [
        {
          ...base,
          transactionType: 'STOCK_OUT',
          warehouseId: operation.warehouseId,
          fromStatus: 'AVAILABLE',
        },
      ];
    case 'adjustment':
      return [
        operation.direction === 'IN'
          ? {
              ...base,
              transactionType: 'ADJUSTMENT_IN',
              warehouseId: operation.warehouseId,
              toStatus: operation.status,
            }
          : {
              ...base,
              transactionType: 'ADJUSTMENT_OUT',
              warehouseId: operation.warehouseId,
              fromStatus: operation.status,
            },
      ];
    case 'transfer': {
      const transferGroupId = randomUUID();
      return [
        {
          ...base,
          transactionType: 'TRANSFER_OUT',
          warehouseId: operation.fromWarehouseId,
          fromStatus: operation.status,
          transferGroupId,
        },
        {
          ...base,
          transactionType: 'TRANSFER_IN',
          warehouseId: operation.toWarehouseId,
          toStatus: operation.status,
          transferGroupId,
        },
      ];
    }
    case 'reclassification':
      return [
        {
          ...base,
          transactionType: 'STATUS_RECLASSIFICATION',
          warehouseId: operation.warehouseId,
          fromStatus: operation.fromStatus,
          toStatus: operation.toStatus,
        },
      ];
  }
}

function balanceChanges(movements: Movement[]): BalanceChange[] {
  return movements.flatMap(({ inventoryItemId, warehouseId, quantity, fromStatus, toStatus }) => [
    ...(fromStatus
      ? [{ inventoryItemId, warehouseId, status: fromStatus, onHand: quantity.negated() }]
      : []),
    ...(toStatus ? [{ inventoryItemId, warehouseId, status: toStatus, onHand: quantity }] : []),
  ]);
}

function sameRequest(stored: InventoryTransaction[], planned: Movement[], userId: string): boolean {
  const describe = (movement: Movement | InventoryTransaction) =>
    [
      movement.transactionType,
      movement.inventoryItemId,
      movement.warehouseId,
      new Decimal(movement.quantity).toString(),
      movement.fromStatus,
      movement.toStatus,
      movement.referenceType,
      movement.referenceId,
      movement.notes,
    ].join('|');
  return (
    stored.length === planned.length &&
    stored.every((row) => row.createdById === userId) &&
    stored.map(describe).sort().join() === planned.map(describe).sort().join()
  );
}

/**
 * A deactivated item or warehouse cannot receive new stock, but what it already
 * holds can still be issued, moved out and corrected.
 */
async function checkReferences(tx: DbClient, operation: StockOperation): Promise<void> {
  const item = await tx.inventoryItem.findUnique({ where: { id: operation.itemId } });
  if (!item) throw invalid('itemId', 'Item does not exist');

  const addsStock =
    operation.kind === 'stock-in' ||
    (operation.kind === 'adjustment' && operation.direction === 'IN');
  if (addsStock) {
    if (item.materialId) {
      await requireUsable(tx, 'materials', item.materialId, 'itemId', 'Item');
    } else {
      await requireUsable(tx, 'products', item.productId!, 'itemId', 'Item');
    }
  }

  const exists = async (id: string, field: string) => {
    if (!(await tx.warehouse.findUnique({ where: { id } }))) {
      throw invalid(field, 'Warehouse does not exist');
    }
  };
  if (operation.kind === 'transfer') {
    // Quality control decides a batch from the stock in the warehouse that produced it.
    if (item.productId && PRODUCTION_STATUSES.includes(operation.status)) {
      throw invalid(
        'status',
        'Products in process, on quality hold or in rework cannot be transferred',
      );
    }
    await exists(operation.fromWarehouseId, 'fromWarehouseId');
    await requireUsable(tx, 'warehouses', operation.toWarehouseId, 'toWarehouseId', 'Warehouse');
  } else if (addsStock) {
    await requireUsable(tx, 'warehouses', operation.warehouseId, 'warehouseId', 'Warehouse');
  } else {
    await exists(operation.warehouseId, 'warehouseId');
  }
}

/** The one way stock changes outside production: ledger and balances commit together. */
export async function moveStock(
  db: Database,
  actor: Actor,
  operation: StockOperation,
): Promise<StockResult> {
  const work = async (tx: DbClient): Promise<StockResult> => {
    await lockIdempotencyKey(tx, operation.idempotencyKey);
    const movements = plan(operation);
    const stored = await findByKey(tx, operation.idempotencyKey);
    if (stored) {
      if (!sameRequest(stored, movements, actor.userId)) throw idempotencyConflict();
      return { transactions: stored, replayed: true };
    }

    await checkReferences(tx, operation);
    await applyBalanceChanges(tx, balanceChanges(movements));
    const transactions = await writeLedger(
      tx,
      actor,
      movements,
      operation.idempotencyKey,
      operation.occurredAt,
    );
    await auditInventory(
      tx,
      actor,
      operation.kind.toUpperCase().replace('-', '_'),
      'inventory_transaction',
      transactions[0]!.id,
      { movements },
    );
    return { transactions, replayed: false };
  };
  return db.$transaction(work, TRANSACTION_LIMITS).catch(mapBusy);
}
