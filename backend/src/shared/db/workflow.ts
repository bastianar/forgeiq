import type { Request } from 'express';
import { AppError } from '../errors/app-error.js';
import { mapBusy, TRANSACTION_LIMITS } from '../../modules/inventory/ledger.js';
import type { Database, DbClient } from './prisma.js';

/** Who is acting. `req` is absent for seeds, which write no audit log. */
export interface PermittedActor {
  userId: string;
  permissions: readonly string[];
  req?: Pick<Request, 'ip'>;
}

export const can = (actor: PermittedActor, permission: string) =>
  actor.permissions.includes(permission);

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
  MO: 'production_order_number_seq',
  BATCH: 'production_batch_number_seq',
  QC: 'quality_inspection_number_seq',
  WO: 'maintenance_work_order_number_seq',
} as const;

export async function nextNumber(tx: DbClient, prefix: keyof typeof SEQUENCES): Promise<string> {
  const rows = await tx.$queryRaw<{ value: bigint }[]>`
    SELECT nextval(${SEQUENCES[prefix]}::regclass) AS value`;
  return `${prefix}-${String(rows[0]!.value).padStart(6, '0')}`;
}
