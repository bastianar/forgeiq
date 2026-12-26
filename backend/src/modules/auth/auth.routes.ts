import { Router, type CookieOptions, type Response } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { authenticate, currentUser } from '../../middleware/authenticate.js';
import {
  createRateLimit,
  CSRF_COOKIE,
  requireAllowedOrigin,
  requireCsrfToken,
} from '../../middleware/browser-guards.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import { lockUser } from '../../shared/db/locks.js';
import type { Database } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { hashPassword, newPasswordSchema, verifyPassword } from '../../shared/utils/password.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import { recordAudit } from '../audit/audit.service.js';
import { loadUserProfile } from '../users/user-profile.js';
import {
  createRefreshToken,
  hashRefreshToken,
  randomToken,
  revokeAllSessions,
  signAccessToken,
} from './session.service.js';

const REFRESH_COOKIE = 'forgeiq_refresh';

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254),
  password: z.string().min(1).max(128),
});
const profileSchema = z.strictObject({ fullName: z.string().trim().min(1).max(120) });
const passwordSchema = z
  .strictObject({
    currentPassword: z.string().min(1).max(128),
    newPassword: newPasswordSchema,
  })
  .refine((body) => body.currentPassword !== body.newPassword, {
    path: ['newPassword'],
    message: 'New password must differ from the current password',
  });

const sessionExpired = () => new AppError(401, 'UNAUTHORIZED', 'Session expired');

export function authRouter(db: Database, env: Env): Router {
  const router = Router();
  const guard = authenticate(db, env.JWT_ACCESS_SECRET);
  const originCheck = requireAllowedOrigin(env.FRONTEND_URL);

  // Compared against when the email is unknown, so both paths take similar time.
  const dummyHash = hashPassword(randomToken());

  const cookieOptions: CookieOptions = {
    path: '/api/v1/auth',
    sameSite: env.COOKIE_SAMESITE,
    secure: env.NODE_ENV === 'production' || env.COOKIE_SAMESITE === 'none',
  };

  function setSessionCookies(res: Response, refresh: { token: string; expiresAt: Date }) {
    const expires = refresh.expiresAt;
    res.cookie(REFRESH_COOKIE, refresh.token, { ...cookieOptions, httpOnly: true, expires });
  }

  function clearSessionCookies(res: Response) {
    res.clearCookie(REFRESH_COOKIE, { ...cookieOptions, httpOnly: true });
    res.clearCookie(CSRF_COOKIE, cookieOptions);
  }

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post(
    '/login',
    createRateLimit(10, { countSuccess: false }),
    validate({ body: loginSchema }),
    async (req, res) => {
      const { body } = validatedInput<{ body: z.infer<typeof loginSchema> }>(res);
      const user = await db.user.findUnique({ where: { email: body.email } });
      const passwordOk = await verifyPassword(
        user?.passwordHash ?? (await dummyHash),
        body.password,
      );

      const rejected = async () => {
        await recordAudit(db, req, {
          userId: user?.id ?? null,
          action: 'LOGIN_FAILED',
          module: 'auth',
          entityType: 'user',
          entityId: user?.id ?? null,
        });
        return new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      };
      if (!user || !passwordOk || !user.isActive) throw await rejected();

      const refresh = await db.$transaction(async (tx) => {
        // The password or status may have changed while the password was being checked.
        await lockUser(tx, user.id);
        const current = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
        if (!current.isActive || current.passwordHash !== user.passwordHash) return null;
        await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
        await recordAudit(tx, req, {
          userId: user.id,
          action: 'LOGIN',
          module: 'auth',
          entityType: 'user',
          entityId: user.id,
        });
        return createRefreshToken(tx, env, user.id);
      });
      if (!refresh) throw await rejected();

      setSessionCookies(res, refresh);
      sendSuccess(
        res,
        {
          user: await loadUserProfile(db, user.id),
          accessToken: await signAccessToken(env, user.id),
        },
        'Signed in',
      );
    },
  );

  router.get('/csrf', createRateLimit(300), (req, res) => {
    const existing: unknown = req.cookies?.[CSRF_COOKIE];
    // Reuse the current value so that several tabs do not invalidate each other.
    const csrfToken =
      typeof existing === 'string' && /^[\w-]{43}$/.test(existing) ? existing : randomToken();
    res.cookie(CSRF_COOKIE, csrfToken, {
      ...cookieOptions,
      maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
    });
    sendSuccess(res, { csrfToken }, 'CSRF token issued');
  });

  router.post('/refresh', createRateLimit(120), originCheck, requireCsrfToken, async (req, res) => {
    const token: unknown = req.cookies?.[REFRESH_COOKIE];
    if (typeof token !== 'string') throw sessionExpired();
    const tokenHash = hashRefreshToken(env, token);

    const rotated = await db.$transaction(async (tx) => {
      const owner = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (!owner) return null;
      await lockUser(tx, owner.userId);
      // Revoking with a condition makes the token usable exactly once.
      const { count } = await tx.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { revokedAt: new Date() },
      });
      if (count !== 1) return null;
      const { user } = await tx.refreshToken.findUniqueOrThrow({
        where: { tokenHash },
        include: { user: true },
      });
      if (!user.isActive) return null;
      return { userId: user.id, refresh: await createRefreshToken(tx, env, user.id) };
    });

    if (!rotated) throw sessionExpired();
    setSessionCookies(res, rotated.refresh);
    sendSuccess(
      res,
      {
        user: await loadUserProfile(db, rotated.userId),
        accessToken: await signAccessToken(env, rotated.userId),
      },
      'Session refreshed',
    );
  });

  router.post('/logout', guard, originCheck, requireCsrfToken, async (req, res) => {
    const user = currentUser(res);
    const token: unknown = req.cookies?.[REFRESH_COOKIE];
    await db.$transaction(async (tx) => {
      await lockUser(tx, user.id);
      const { count } =
        typeof token === 'string'
          ? await tx.refreshToken.updateMany({
              where: { userId: user.id, tokenHash: hashRefreshToken(env, token), revokedAt: null },
              data: { revokedAt: new Date() },
            })
          : { count: 0 };
      // The cookie was already rotated or is not this user's, so the live
      // session cannot be identified. End all of them rather than none.
      if (count === 0) await revokeAllSessions(tx, user.id);
      await recordAudit(tx, req, {
        userId: user.id,
        action: 'LOGOUT',
        module: 'auth',
        entityType: 'user',
        entityId: user.id,
      });
    });
    clearSessionCookies(res);
    sendSuccess(res, null, 'Signed out');
  });

  router.get('/me', guard, (_req, res) => {
    sendSuccess(res, currentUser(res), 'Current user retrieved');
  });

  router.patch('/me', guard, validate({ body: profileSchema }), async (req, res) => {
    const user = currentUser(res);
    const { body } = validatedInput<{ body: z.infer<typeof profileSchema> }>(res);
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: body });
      await recordAudit(tx, req, {
        userId: user.id,
        action: 'PROFILE_UPDATED',
        module: 'auth',
        entityType: 'user',
        entityId: user.id,
        previousValue: { fullName: user.fullName },
        newValue: body,
      });
    });
    sendSuccess(res, { ...user, ...body }, 'Profile updated');
  });

  router.patch(
    '/change-password',
    guard,
    createRateLimit(10, { countSuccess: false }),
    validate({ body: passwordSchema }),
    async (req, res) => {
      const { id } = currentUser(res);
      const { body } = validatedInput<{ body: z.infer<typeof passwordSchema> }>(res);
      const user = await db.user.findUniqueOrThrow({ where: { id } });
      if (!(await verifyPassword(user.passwordHash, body.currentPassword))) {
        // 422, not 401: the session itself is still valid.
        throw new AppError(422, 'INVALID_CREDENTIALS', 'Current password is incorrect');
      }

      const passwordHash = await hashPassword(body.newPassword);
      await db.$transaction(async (tx) => {
        await lockUser(tx, id);
        const { count } = await tx.user.updateMany({
          where: { id, passwordHash: user.passwordHash },
          data: { passwordHash },
        });
        if (count !== 1) {
          throw new AppError(422, 'INVALID_CREDENTIALS', 'Current password is incorrect');
        }
        await revokeAllSessions(tx, id);
        await recordAudit(tx, req, {
          userId: id,
          action: 'PASSWORD_CHANGED',
          module: 'auth',
          entityType: 'user',
          entityId: id,
        });
      });
      clearSessionCookies(res);
      sendSuccess(res, null, 'Password changed. Sign in again.');
    },
  );

  return router;
}
