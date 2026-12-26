import { createHmac, randomBytes } from 'node:crypto';
import { SignJWT } from 'jose';
import type { Env } from '../../config/env.js';
import { JWT_ALGORITHM, JWT_ISSUER } from '../../middleware/authenticate.js';
import type { DbClient } from '../../shared/db/prisma.js';

export const randomToken = () => randomBytes(32).toString('base64url');

/** Refresh tokens are stored only as a keyed hash. */
export function hashRefreshToken(env: Env, token: string): string {
  return createHmac('sha256', env.JWT_REFRESH_SECRET).update(token).digest('hex');
}

export function signAccessToken(env: Env, userId: string): Promise<string> {
  return new SignJWT()
    .setProtectedHeader({ alg: JWT_ALGORITHM })
    .setIssuer(JWT_ISSUER)
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${env.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(new TextEncoder().encode(env.JWT_ACCESS_SECRET));
}

export async function createRefreshToken(db: DbClient, env: Env, userId: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  await db.refreshToken.create({
    data: { userId, expiresAt, tokenHash: hashRefreshToken(env, token) },
  });
  return { token, expiresAt };
}

export async function revokeAllSessions(db: DbClient, userId: string): Promise<void> {
  await db.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
