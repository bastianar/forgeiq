import type { RequestHandler, Response } from 'express';
import { jwtVerify } from 'jose';
import type { PermissionKey } from '../shared/constants/permissions.js';
import type { Database } from '../shared/db/prisma.js';
import { AppError } from '../shared/errors/app-error.js';
import { loadUserProfile, type UserProfile } from '../modules/users/user-profile.js';

export const JWT_ALGORITHM = 'HS256';
export const JWT_ISSUER = 'forgeiq';

const unauthorized = () => new AppError(401, 'UNAUTHORIZED', 'Authentication required');

/**
 * Verifies the access token, then reads the user from the database so that
 * deactivation and permission changes take effect on the next request.
 */
export function authenticate(db: Database, secret: string): RequestHandler {
  const key = new TextEncoder().encode(secret);

  return async (req, res, next) => {
    const [scheme, token] = req.get('authorization')?.split(' ') ?? [];
    if (scheme !== 'Bearer' || !token) throw unauthorized();

    let userId: string;
    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        requiredClaims: ['sub', 'exp'],
      });
      userId = payload.sub!;
    } catch {
      throw unauthorized();
    }

    const profile = await loadUserProfile(db, userId);
    if (!profile) throw unauthorized();
    res.locals.user = profile;
    next();
  };
}

export function currentUser(res: Response): UserProfile {
  const user = res.locals.user as UserProfile | undefined;
  if (!user) throw unauthorized();
  return user;
}

/** Exact-key permission check. Must run after `authenticate`. */
export function requirePermission(permission: PermissionKey): RequestHandler {
  return (_req, res, next) => {
    if (!currentUser(res).permissions.includes(permission)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
    }
    next();
  };
}
