import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../shared/db/prisma.js';
import { forbidden, type PermittedActor } from '../../shared/db/workflow.js';
import { recordAudit } from '../audit/audit.service.js';

export {
  can,
  forbidden,
  nextNumber,
  notFound,
  requireStatus,
  transaction,
} from '../../shared/db/workflow.js';
export type ProcurementActor = PermittedActor;

export const userName = { select: { id: true, fullName: true } } as const;
export const materialInfo = {
  select: { id: true, materialCode: true, name: true, unit: true },
} as const;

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
