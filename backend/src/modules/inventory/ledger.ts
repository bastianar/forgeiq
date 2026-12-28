import type { Request } from 'express';
import type {
  InventoryStatus,
  InventoryTransactionType,
  Prisma,
} from '../../generated/prisma/client.js';
import { Prisma as PrismaNamespace } from '../../generated/prisma/client.js';
import type { DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { recordAudit } from '../audit/audit.service.js';

export const { Decimal } = PrismaNamespace;
export type Decimal = Prisma.Decimal;

/** Largest value DECIMAL(18,4) holds. */
const MAX_QUANTITY = new Decimal('99999999999999.9999');

export interface Actor {
  userId: string;
  /** Present for API calls, which are audited; seeds have no request. */
  req?: Pick<Request, 'ip'>;
}

export interface BalanceKey {
  inventoryItemId: string;
  warehouseId: string;
  status: InventoryStatus;
}

export interface BalanceChange extends BalanceKey {
  onHand?: Decimal;
  reserved?: Decimal;
}

export interface Movement {
  transactionType: InventoryTransactionType;
  inventoryItemId: string;
  warehouseId: string;
  quantity: Decimal;
  fromStatus: InventoryStatus | null;
  toStatus: InventoryStatus | null;
  referenceType: string;
  referenceId: string | null;
  transferGroupId: string | null;
  notes: string | null;
}

const keyOf = (change: BalanceKey) =>
  `${change.inventoryItemId}|${change.warehouseId}|${change.status}`;

export const insufficient = (required: Decimal, available: Decimal) =>
  new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough available stock', {
    required: required.toString(),
    available: available.toString(),
  });

/** Creates the balance row if needed and locks it until the transaction ends. */
export async function lockBalance(tx: DbClient, key: BalanceKey) {
  const { inventoryItemId, warehouseId, status } = key;
  await tx.inventoryBalance.createMany({
    data: [{ inventoryItemId, warehouseId, status }],
    skipDuplicates: true,
  });
  await tx.$queryRaw`
    SELECT id FROM inventory_balances
    WHERE inventory_item_id = ${inventoryItemId}::uuid
      AND warehouse_id = ${warehouseId}::uuid
      AND status = ${status}::"InventoryStatus"
    FOR UPDATE`;
  return tx.inventoryBalance.findUniqueOrThrow({
    where: { inventoryItemId_warehouseId_status: { inventoryItemId, warehouseId, status } },
  });
}

/**
 * Locks several balances in the one order every writer follows. Call it before
 * touching more than one balance from separate steps, or two transactions
 * taking them in opposite order deadlock.
 */
export async function lockBalances(tx: DbClient, keys: BalanceKey[]): Promise<void> {
  for (const key of [...keys].sort((a, b) => keyOf(a).localeCompare(keyOf(b)))) {
    await lockBalance(tx, key);
  }
}

/**
 * Applies changes to the balance projection. Rows are locked in one global
 * order so concurrent operations cannot deadlock, and no balance may end up
 * negative or with less on hand than is reserved.
 */
export async function applyBalanceChanges(tx: DbClient, changes: BalanceChange[]): Promise<void> {
  const ordered = [...changes].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  for (const change of ordered) {
    const balance = await lockBalance(tx, change);
    const onHand = balance.quantityOnHand.plus(change.onHand ?? 0);
    const reserved = balance.quantityReserved.plus(change.reserved ?? 0);
    if (onHand.lessThan(reserved) || reserved.isNegative()) {
      const free = balance.quantityOnHand.minus(balance.quantityReserved);
      throw insufficient((change.onHand?.negated() ?? change.reserved)!, free);
    }
    if (onHand.greaterThan(MAX_QUANTITY)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'The resulting stock quantity is too large');
    }
    await tx.inventoryBalance.update({
      where: { id: balance.id },
      data: { quantityOnHand: onHand, quantityReserved: reserved },
    });
  }
}

/** Serialises requests that carry the same key, so a retry sees the first result. */
export async function lockIdempotencyKey(tx: DbClient, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`idempotency:${key}`}))`;
}

export async function findByKey(tx: DbClient, key: string) {
  const first = await tx.inventoryTransaction.findUnique({ where: { idempotencyKey: key } });
  if (!first) return null;
  if (!first.transferGroupId) return [first];
  return tx.inventoryTransaction.findMany({
    where: { transferGroupId: first.transferGroupId },
    orderBy: { transactionType: 'desc' },
  });
}

/** Room for a queue of writers on one balance before giving up. */
export const TRANSACTION_LIMITS = { maxWait: 10_000, timeout: 15_000 };

/** A timeout or deadlock rolled everything back, so the same request can be sent again. */
export function mapBusy(error: unknown): never {
  if (
    error instanceof PrismaNamespace.PrismaClientKnownRequestError &&
    (error.code === 'P2028' || error.code === 'P2034' || /40P01|deadlock/i.test(error.message))
  ) {
    throw new AppError(
      409,
      'INVENTORY_STATUS_CONFLICT',
      'The stock is busy with other changes. Try again.',
    );
  }
  throw error;
}

export const idempotencyConflict = () =>
  new AppError(
    409,
    'IDEMPOTENCY_CONFLICT',
    'This idempotency key was already used for a different request',
  );

/** Appends ledger rows; the key, unique in the database, goes on the first one. */
export async function writeLedger(
  tx: DbClient,
  actor: Actor,
  movements: Movement[],
  /** Null when the caller's own state already prevents a repeat. */
  idempotencyKey: string | null,
  occurredAt?: Date,
) {
  const rows = [];
  for (const [index, movement] of movements.entries()) {
    rows.push(
      await tx.inventoryTransaction.create({
        data: {
          ...movement,
          idempotencyKey: index === 0 ? idempotencyKey : null,
          createdById: actor.userId,
          ...(occurredAt && { createdAt: occurredAt }),
        },
      }),
    );
  }
  return rows;
}

export async function auditInventory(
  tx: DbClient,
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string,
  value: object,
): Promise<void> {
  if (!actor.req) return;
  await recordAudit(tx, actor.req, {
    userId: actor.userId,
    action,
    module: 'inventory',
    entityType,
    entityId,
    newValue: JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue,
  });
}
