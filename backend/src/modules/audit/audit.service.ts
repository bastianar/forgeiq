import type { Request } from 'express';
import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../shared/db/prisma.js';

export interface AuditEntry {
  userId: string | null;
  action: string;
  module: 'auth' | 'users';
  entityType: string;
  entityId?: string | null;
  previousValue?: Prisma.InputJsonValue;
  newValue?: Prisma.InputJsonValue;
}

/**
 * Appends an audit record. Callers must pass only safe fields: never passwords,
 * hashes or tokens. Pass a transaction client so the record commits with the change.
 */
export async function recordAudit(db: DbClient, req: Request, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({ data: { ...entry, ipAddress: req.ip ?? null } });
}
