import { Router, type Response } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { authenticate, currentUser, requirePermission } from '../../middleware/authenticate.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { PermissionKey } from '../../shared/constants/permissions.js';
import type { Database } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { paginationShape, sendPage } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import { decimal, id, text } from '../master-data/fields.js';
import * as queries from './queries.js';
import { moveStock, type StockOperation } from './stock.service.js';

const status = z.enum(['AVAILABLE', 'WORK_IN_PROGRESS', 'QC_HOLD', 'QUARANTINED', 'REWORK']);
const transactionType = z.enum([
  'STOCK_IN',
  'STOCK_OUT',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'PRODUCTION_CONSUMPTION',
  'PRODUCTION_OUTPUT',
  'GOODS_RECEIPT',
  'STATUS_RECLASSIFICATION',
]);

const search = z.string().trim().max(100).optional();
const scope = { ...paginationShape, itemId: id.optional(), warehouseId: id.optional() };

const itemsQuery = z.strictObject({
  ...paginationShape,
  search,
  itemType: z.enum(['RAW_MATERIAL', 'COMPONENT', 'PRODUCT']).optional(),
  lowStock: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
const balancesQuery = z.strictObject({ ...scope, search, status: status.optional() });
/** Calendar dates are read in Asia/Jakarta (UTC+7, no daylight saving). */
const day = z.iso
  .date()
  .refine((value) => value >= '1900-01-01', 'Date must be 1900-01-01 or later')
  .transform((value) => new Date(`${value}T00:00:00+07:00`));
const transactionsQuery = z.strictObject({
  ...scope,
  search,
  type: transactionType.optional(),
  dateFrom: day.optional(),
  dateTo: day.optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});
const reservationsQuery = z.strictObject({
  ...scope,
  status: z.enum(['ACTIVE', 'PARTIALLY_CONSUMED', 'CONSUMED', 'RELEASED']).optional(),
});

const movement = {
  itemId: id,
  quantity: decimal(14, 4, { positive: true }),
  idempotencyKey: z.string().trim().min(8).max(100),
};
const notes = z
  .string()
  .trim()
  .max(500)
  .transform((value) => value || null)
  .nullish();
const reason = text(500);

const stockSchema = z.strictObject({ ...movement, warehouseId: id, notes });
const adjustmentSchema = z.strictObject({
  ...movement,
  warehouseId: id,
  direction: z.enum(['IN', 'OUT']),
  status,
  reason,
});
const transferSchema = z
  .strictObject({ ...movement, fromWarehouseId: id, toWarehouseId: id, status, notes })
  .refine((body) => body.fromWarehouseId !== body.toWarehouseId, {
    message: 'Choose a different destination warehouse',
    path: ['toWarehouseId'],
  });
const WORKFLOW_REFERENCES = [
  'GOODS_RECEIPT',
  'MATERIAL_CONSUMPTION',
  'PRODUCTION_RESULT',
  'QC_INSPECTION',
  'QC_REWORK',
];

const reclassificationSchema = z
  .strictObject({
    ...movement,
    warehouseId: id,
    fromStatus: status,
    toStatus: status,
    reason,
    referenceType: z
      .string()
      .trim()
      .regex(/^[A-Z_]{1,40}$/)
      // Workflows read these ledger rows as proof that they happened.
      .refine(
        (value) => !WORKFLOW_REFERENCES.includes(value),
        'This reference type is reserved for the workflow that records it',
      )
      .optional(),
    referenceId: id.optional(),
  })
  .refine((body) => body.fromStatus !== body.toStatus, {
    message: 'Choose a different target status',
    path: ['toStatus'],
  });

export function inventoryRouter(db: Database, env: Env): Router {
  const router = Router();
  const auth = authenticate(db, env.JWT_ACCESS_SECRET);
  const read = [auth, requirePermission('inventory.read')] as const;

  const paged = (
    res: Response,
    query: { page: number; limit: number },
    result: { rows: object[]; totalRecords: number },
    message: string,
  ) => {
    const { page, limit } = query;
    sendPage(res, result.rows, { page, limit, totalRecords: result.totalRecords }, message);
  };

  router.get('/inventory/summary', ...read, async (_req, res) => {
    sendSuccess(res, await queries.summary(db), 'Inventory summary');
  });

  router.get('/inventory/items', ...read, validate({ query: itemsQuery }), async (_req, res) => {
    const { query } = validatedInput<{ query: z.infer<typeof itemsQuery> }>(res);
    paged(res, query, await queries.listItems(db, query), 'Inventory items');
  });

  router.get(
    '/inventory/balances',
    ...read,
    validate({ query: balancesQuery }),
    async (_req, res) => {
      const { query } = validatedInput<{ query: z.infer<typeof balancesQuery> }>(res);
      paged(res, query, await queries.listBalances(db, query), 'Inventory balances');
    },
  );

  router.get(
    '/inventory/transactions',
    ...read,
    validate({ query: transactionsQuery }),
    async (_req, res) => {
      const { query } = validatedInput<{ query: z.infer<typeof transactionsQuery> }>(res);
      const { dateFrom, dateTo, ...filters } = query;
      const result = await queries.listTransactions(db, {
        ...filters,
        from: dateFrom,
        before: dateTo && new Date(dateTo.getTime() + 86_400_000),
      });
      paged(res, query, result, 'Inventory transactions');
    },
  );

  router.get(
    '/inventory/reservations',
    ...read,
    validate({ query: reservationsQuery }),
    async (_req, res) => {
      const { query } = validatedInput<{ query: z.infer<typeof reservationsQuery> }>(res);
      paged(res, query, await queries.listReservations(db, query), 'Inventory reservations');
    },
  );

  function operation<T>(
    path: string,
    permission: PermissionKey,
    schema: z.ZodType<T>,
    toOperation: (body: T) => StockOperation,
  ) {
    router.post(
      path,
      auth,
      requirePermission(permission),
      validate({ body: schema }),
      async (req, res) => {
        const { body } = validatedInput<{ body: T }>(res);
        const actor = { userId: currentUser(res).id, req };
        const result = await moveStock(db, actor, toOperation(body));
        if (!result.transactions[0]) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'No entry');
        sendSuccess(
          res,
          {
            replayed: result.replayed,
            transactions: result.transactions.map((row) => ({ ...row, idempotencyKey: undefined })),
          },
          result.replayed ? 'Already recorded' : 'Stock updated',
          result.replayed ? 200 : 201,
        );
      },
    );
  }

  operation('/inventory/stock-in', 'inventory.stock_in', stockSchema, (body) => ({
    kind: 'stock-in',
    ...body,
  }));
  operation('/inventory/stock-out', 'inventory.stock_out', stockSchema, (body) => ({
    kind: 'stock-out',
    ...body,
  }));
  operation(
    '/inventory/adjustments',
    'inventory.adjust',
    adjustmentSchema,
    ({ reason: why, ...body }) => ({ kind: 'adjustment', notes: why, ...body }),
  );
  operation('/inventory/transfers', 'inventory.transfer', transferSchema, (body) => ({
    kind: 'transfer',
    ...body,
  }));
  operation(
    '/inventory/reclassifications',
    'inventory.reclassify',
    reclassificationSchema,
    ({ reason: why, ...body }) => ({ kind: 'reclassification', notes: why, ...body }),
  );

  return router;
}
