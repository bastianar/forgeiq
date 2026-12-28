import type { Prisma } from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { mapBusy, TRANSACTION_LIMITS, type Actor } from '../inventory/ledger.js';

export interface ProcurementActor extends Actor {
  permissions: readonly string[];
}

export const can = (actor: ProcurementActor, permission: string) =>
  actor.permissions.includes(permission);

export const userName = { select: { id: true, fullName: true } } as const;
export const materialInfo = {
  select: { id: true, materialCode: true, name: true, unit: true },
} as const;

export const notFound = (label: string) =>
  new AppError(404, 'RESOURCE_NOT_FOUND', `${label} not found`);

export const forbidden = (message = 'You do not have permission to perform this action') =>
  new AppError(403, 'FORBIDDEN', message);

export function requireStatus<T extends string>(
  record: { status: T },
  allowed: readonly T[],
  action: string,
): void {
  if (!allowed.includes(record.status)) {
    const state = record.status.toLowerCase().replaceAll('_', ' ');
    throw new AppError(409, 'INVALID_STATUS_TRANSITION', `Cannot ${action} while ${state}`, {
      status: record.status,
    });
  }
}

export const transaction = <T>(db: Database, work: (tx: DbClient) => Promise<T>): Promise<T> =>
  db.$transaction(work, TRANSACTION_LIMITS).catch(mapBusy);

const SEQUENCES = {
  PR: 'requisition_number_seq',
  PO: 'purchase_order_number_seq',
  GR: 'goods_receipt_number_seq',
} as const;

export async function nextNumber(tx: DbClient, prefix: keyof typeof SEQUENCES): Promise<string> {
  const rows = await tx.$queryRaw<{ value: bigint }[]>`
    SELECT nextval(${SEQUENCES[prefix]}::regclass) AS value`;
  return `${prefix}-${String(rows[0]!.value).padStart(6, '0')}`;
}

/**
 * Maker-checker covers everyone who shaped the record, not only its creator.
 * The audit log is written in the same transaction as each change, so it is
 * the record of who did that.
 */
export async function assertNotAuthor(
  tx: DbClient,
  actor: ProcurementActor,
  entityType: string,
  entityId: string,
): Promise<void> {
  const authored = await tx.auditLog.findFirst({
    where: {
      userId: actor.userId,
      module: 'procurement',
      entityType,
      entityId,
      action: { in: ['CREATE', 'UPDATE', 'SUBMIT'] },
    },
    select: { id: true },
  });
  if (authored) throw forbidden('You cannot decide on a record you created, edited, or submitted');
}

/** Audits API calls; the demo seed has no request and writes none. */
export async function audit(
  tx: DbClient,
  actor: ProcurementActor,
  action: string,
  entityType: string,
  entityId: string,
  value: object,
): Promise<void> {
  if (!actor.req) return;
  await recordAudit(tx, actor.req, {
    userId: actor.userId,
    action,
    module: 'procurement',
    entityType,
    entityId,
    newValue: JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue,
  });
}
