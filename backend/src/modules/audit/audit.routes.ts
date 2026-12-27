import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../shared/db/prisma.js';
import { definedOnly } from '../../shared/utils/defined.js';
import { AppError } from '../../shared/errors/app-error.js';
import { paginationShape, sendPage } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';

const listSchema = z.strictObject({
  ...paginationShape,
  module: z.string().max(50).optional(),
  action: z.string().max(80).optional(),
  userId: z.uuid().optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});
const idParams = z.object({ id: z.uuid() });

const withActor = { user: { select: { id: true, fullName: true, email: true } } } as const;

/** Calendar dates are read in Asia/Jakarta (UTC+7, no daylight saving). */
const startOfDay = (date: string) => new Date(`${date}T00:00:00+07:00`);
const DAY_MS = 86_400_000;

export function auditRouter(db: Database, env: Env): Router {
  const router = Router();
  router.use(authenticate(db, env.JWT_ACCESS_SECRET), requirePermission('audit.read'));

  router.get('/', validate({ query: listSchema }), async (_req, res) => {
    const { query } = validatedInput<{ query: z.infer<typeof listSchema> }>(res);
    const { page, limit, startDate, endDate, sortOrder, ...filters } = query;
    const where: Prisma.AuditLogWhereInput = {
      ...definedOnly(filters),
      createdAt: {
        ...(startDate && { gte: startOfDay(startDate) }),
        ...(endDate && { lt: new Date(startOfDay(endDate).getTime() + DAY_MS) }),
      },
    };
    const [logs, totalRecords] = await db.$transaction([
      db.auditLog.findMany({
        where,
        include: withActor,
        orderBy: [{ createdAt: sortOrder }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.auditLog.count({ where }),
    ]);
    sendPage(res, logs, { page, limit, totalRecords }, 'Audit logs retrieved');
  });

  router.get('/:id', validate({ params: idParams }), async (_req, res) => {
    const { params } = validatedInput<{ params: z.infer<typeof idParams> }>(res);
    const log = await db.auditLog.findUnique({ where: { id: params.id }, include: withActor });
    if (!log) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Audit log not found');
    sendSuccess(res, log, 'Audit log retrieved');
  });

  return router;
}
