import { timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AppError } from '../shared/errors/app-error.js';

export const CSRF_COOKIE = 'forgeiq_csrf';
export const CSRF_HEADER = 'x-csrf-token';

function originOf(value: string): string | undefined {
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

/** Rejects requests whose Origin (or Referer) is not on the allowlist. */
export function requireAllowedOrigin(allowed: string[]): RequestHandler {
  return (req, _res, next) => {
    const source = req.get('origin') ?? req.get('referer');
    const origin = source ? originOf(source) : undefined;
    if (!origin || !allowed.includes(origin)) {
      throw new AppError(403, 'FORBIDDEN', 'Request origin is not allowed');
    }
    next();
  };
}

/** Double-submit check: the header must repeat the CSRF cookie. */
export const requireCsrfToken: RequestHandler = (req, _res, next) => {
  const cookie: unknown = req.cookies?.[CSRF_COOKIE];
  const header = req.get(CSRF_HEADER);
  const matches =
    typeof cookie === 'string' &&
    header !== undefined &&
    cookie.length === header.length &&
    timingSafeEqual(Buffer.from(cookie), Buffer.from(header));
  if (!matches) throw new AppError(403, 'FORBIDDEN', 'Invalid CSRF token');
  next();
};

/** In-memory limiter, per client IP unless keyed; sufficient for a single backend instance. */
export function createRateLimit(
  limit: number,
  options: { countSuccess?: boolean; key?: (res: Response) => string } = {},
) {
  const { key } = options;
  return rateLimit({
    ...(key && { keyGenerator: (_req: Request, res: Response) => key(res) }),
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: options.countSuccess === false,
    handler: () => {
      throw new AppError(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests. Try again later.');
    },
  });
}
