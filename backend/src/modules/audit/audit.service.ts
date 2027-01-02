import type { Request } from 'express';
import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../shared/db/prisma.js';

export const AUDIT_MODULES = [
  'auth',
  'users',
  'employees',
  'inventory',
  'production',
  'maintenance',
  'quality',
  'procurement',
  'ai',
] as const;

export type AuditModule = (typeof AUDIT_MODULES)[number];

export interface AuditEntry {
  userId: string | null;
  action: string;
  module: AuditModule;
  entityType: string;
  entityId?: string | null;
  previousValue?: Prisma.InputJsonValue;
  newValue?: Prisma.InputJsonValue;
}

/**
 * Appends an audit record. Callers must pass only safe fields: never passwords,
 * hashes or tokens. Pass a transaction client so the record commits with the change.
 */
export async function recordAudit(
  db: DbClient,
  req: Pick<Request, 'ip'>,
  entry: AuditEntry,
): Promise<void> {
  await db.auditLog.create({ data: { ...entry, ipAddress: req.ip ?? null } });
}
