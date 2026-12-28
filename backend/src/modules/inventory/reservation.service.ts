import type { InventoryReservation, ReservationStatus } from '../../generated/prisma/client.js';
import type { DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { invalid, requireUsable } from '../master-data/references.js';
import {
  applyBalanceChanges,
  auditInventory,
  Decimal,
  findByKey,
  idempotencyConflict,
  insufficient,
  lockBalance,
  lockBalances,
  lockIdempotencyKey,
  writeLedger,
  type Actor,
} from './ledger.js';

/*
 * Reservations have no endpoint of their own: production planning, consumption
 * and completion (Phase 6) call these inside their own transaction, so the
 * order and its stock change together.
 */

const outstanding = (r: InventoryReservation) =>
  r.reservedQuantity.minus(r.consumedQuantity).minus(r.releasedQuantity);

function positive(quantity: string) {
  const value = new Decimal(quantity);
  if (!value.greaterThan(0) || value.decimalPlaces() > 4) {
    throw invalid('quantity', 'Quantity must be positive with at most 4 decimals');
  }
  return value;
}

export async function reserveStock(
  tx: DbClient,
  actor: Actor,
  input: { itemId: string; warehouseId: string; productionOrderId: string; quantity: string },
) {
  const quantity = positive(input.quantity);
  const key = {
    inventoryItemId: input.itemId,
    warehouseId: input.warehouseId,
    status: 'AVAILABLE' as const,
  };
  await requireUsable(tx, 'warehouses', input.warehouseId, 'warehouseId', 'Warehouse');
  // The balance lock also serialises the duplicate check below.
  await lockBalance(tx, key);
  const where = {
    inventoryItemId_warehouseId_productionOrderId: {
      inventoryItemId: input.itemId,
      warehouseId: input.warehouseId,
      productionOrderId: input.productionOrderId,
    },
  };
  if (await tx.inventoryReservation.findUnique({ where })) {
    throw new AppError(409, 'DUPLICATE_RESOURCE', 'This order already has a reservation here');
  }
  await applyBalanceChanges(tx, [{ ...key, reserved: quantity }]);
  const reservation = await tx.inventoryReservation.create({
    data: {
      inventoryItemId: input.itemId,
      warehouseId: input.warehouseId,
      productionOrderId: input.productionOrderId,
      reservedQuantity: quantity,
    },
  });
  await auditInventory(
    tx,
    actor,
    'RESERVATION_CREATED',
    'inventory_reservation',
    reservation.id,
    reservation,
  );
  return reservation;
}

async function findReservation(tx: DbClient, reservationId: string) {
  const found = await tx.inventoryReservation.findUnique({ where: { id: reservationId } });
  if (!found) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Reservation not found');
  return found;
}

const availableKey = ({ inventoryItemId, warehouseId }: InventoryReservation) => ({
  inventoryItemId,
  warehouseId,
  status: 'AVAILABLE' as const,
});

/** Locks the balance before the reservation, the same order every writer uses. */
async function lockReservation(tx: DbClient, reservationId: string) {
  await lockBalance(tx, availableKey(await findReservation(tx, reservationId)));
  await tx.$queryRaw`SELECT id FROM inventory_reservations WHERE id = ${reservationId}::uuid FOR UPDATE`;
  return tx.inventoryReservation.findUniqueOrThrow({ where: { id: reservationId } });
}

function assertOpen(reservation: InventoryReservation, quantity: Decimal) {
  if (reservation.status === 'CONSUMED' || reservation.status === 'RELEASED') {
    throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'The reservation is closed');
  }
  if (quantity.greaterThan(outstanding(reservation))) {
    throw insufficient(quantity, outstanding(reservation));
  }
}

/** Issues reserved material: on-hand and reserved fall by the same amount. */
export async function consumeReservation(
  tx: DbClient,
  actor: Actor,
  input: {
    reservationId: string;
    quantity: string;
    idempotencyKey: string;
    referenceId: string;
    /** Set by seeds to date history; requests use the current time. */
    occurredAt?: Date | undefined;
  },
) {
  const quantity = positive(input.quantity);
  await lockIdempotencyKey(tx, input.idempotencyKey);
  const target = await findReservation(tx, input.reservationId);
  const stored = await findByKey(tx, input.idempotencyKey);
  if (stored) {
    const [row] = stored;
    if (
      row!.transactionType !== 'PRODUCTION_CONSUMPTION' ||
      row!.referenceId !== input.referenceId ||
      row!.inventoryItemId !== target.inventoryItemId ||
      row!.warehouseId !== target.warehouseId ||
      row!.createdById !== actor.userId ||
      !row!.quantity.equals(quantity)
    ) {
      throw idempotencyConflict();
    }
    return { transaction: row!, replayed: true };
  }

  const reservation = await lockReservation(tx, input.reservationId);
  assertOpen(reservation, quantity);
  const { inventoryItemId, warehouseId } = reservation;
  await applyBalanceChanges(tx, [
    {
      inventoryItemId,
      warehouseId,
      status: 'AVAILABLE',
      onHand: quantity.negated(),
      reserved: quantity.negated(),
    },
  ]);
  const [transaction] = await writeLedger(
    tx,
    actor,
    [
      {
        transactionType: 'PRODUCTION_CONSUMPTION',
        inventoryItemId,
        warehouseId,
        quantity,
        fromStatus: 'AVAILABLE',
        toStatus: null,
        referenceType: 'MATERIAL_CONSUMPTION',
        referenceId: input.referenceId,
        transferGroupId: null,
        notes: null,
      },
    ],
    input.idempotencyKey,
    input.occurredAt,
  );
  const status: ReservationStatus = outstanding(reservation).equals(quantity)
    ? 'CONSUMED'
    : 'PARTIALLY_CONSUMED';
  const updated = await tx.inventoryReservation.update({
    where: { id: reservation.id },
    data: { consumedQuantity: reservation.consumedQuantity.plus(quantity), status },
  });
  await auditInventory(
    tx,
    actor,
    'RESERVATION_CONSUMED',
    'inventory_reservation',
    reservation.id,
    updated,
  );
  return { transaction: transaction!, replayed: false };
}

/** Gives back reserved stock without moving it. Omit `quantity` to release the rest. */
export async function releaseReservation(
  tx: DbClient,
  actor: Actor,
  input: { reservationId: string; quantity?: string },
) {
  const reservation = await lockReservation(tx, input.reservationId);
  const quantity = input.quantity ? positive(input.quantity) : outstanding(reservation);
  assertOpen(reservation, quantity);
  await applyBalanceChanges(tx, [
    {
      inventoryItemId: reservation.inventoryItemId,
      warehouseId: reservation.warehouseId,
      status: 'AVAILABLE',
      reserved: quantity.negated(),
    },
  ]);
  const updated = await tx.inventoryReservation.update({
    where: { id: reservation.id },
    data: {
      releasedQuantity: reservation.releasedQuantity.plus(quantity),
      status: outstanding(reservation).equals(quantity) ? 'RELEASED' : reservation.status,
    },
  });
  await auditInventory(
    tx,
    actor,
    'RESERVATION_RELEASED',
    'inventory_reservation',
    reservation.id,
    updated,
  );
  return updated;
}

/*
 * Use these, not a loop over the single forms, when one transaction touches
 * several materials: they lock every balance in the global order first.
 */

export async function reserveStocks(
  tx: DbClient,
  actor: Actor,
  lines: Parameters<typeof reserveStock>[2][],
) {
  await lockBalances(
    tx,
    lines.map((line) => ({
      inventoryItemId: line.itemId,
      warehouseId: line.warehouseId,
      status: 'AVAILABLE',
    })),
  );
  const reservations = [];
  for (const line of lines) reservations.push(await reserveStock(tx, actor, line));
  return reservations;
}

async function lockReservationBalances(tx: DbClient, reservationIds: string[]) {
  const found = [];
  for (const id of reservationIds) found.push(await findReservation(tx, id));
  await lockBalances(tx, found.map(availableKey));
}

export async function consumeReservations(
  tx: DbClient,
  actor: Actor,
  lines: Parameters<typeof consumeReservation>[2][],
) {
  for (const key of lines.map((line) => line.idempotencyKey).sort()) {
    await lockIdempotencyKey(tx, key);
  }
  await lockReservationBalances(
    tx,
    lines.map((line) => line.reservationId),
  );
  const results = [];
  for (const line of lines) results.push(await consumeReservation(tx, actor, line));
  return results;
}

export async function releaseReservations(tx: DbClient, actor: Actor, reservationIds: string[]) {
  await lockReservationBalances(tx, reservationIds);
  const released = [];
  for (const reservationId of reservationIds) {
    released.push(await releaseReservation(tx, actor, { reservationId }));
  }
  return released;
}
