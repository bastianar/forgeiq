import type { DbClient } from './prisma.js';

/**
 * Row lock held until the transaction ends. Everything that issues or ends a
 * user's sessions takes it, so a new token cannot slip past a revocation.
 */
export async function lockUser(tx: DbClient, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
}

/** Serializes user and role administration, whose checks read several rows. */
export async function lockAdministration(tx: DbClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('forgeiq.administration'))`;
}
