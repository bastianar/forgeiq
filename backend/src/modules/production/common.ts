import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../shared/db/prisma.js';
import type { PermittedActor } from '../../shared/db/workflow.js';
import { recordAudit } from '../audit/audit.service.js';

export async function audit(
  tx: DbClient,
  actor: PermittedActor,
  action: string,
  entityType: string,
  entityId: string,
  value: object,
): Promise<void> {
  if (!actor.req) return;
  await recordAudit(tx, actor.req, {
    userId: actor.userId,
    action,
    module: 'production',
    entityType,
    entityId,
    newValue: JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue,
  });
}

/** Today's calendar date where the plants are, as Prisma stores a DATE. */
export const jakartaDate = (instant: Date = new Date()) =>
  new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(instant));
