import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { authenticate, currentUser, requirePermission } from '../../middleware/authenticate.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { PermissionKey } from '../../shared/constants/permissions.js';
import type { Database } from '../../shared/db/prisma.js';
import { paginationShape, sendPage } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import { date, decimal, id, nonEmpty, text } from '../master-data/fields.js';
import { forbidden, type ProcurementActor } from './common.js';
import * as orders from './order.service.js';
import * as receipts from './receipt.service.js';
import * as requisitions from './requisition.service.js';

const search = z.string().trim().max(100).optional();
const flag = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();
const notes = z
  .string()
  .trim()
  .max(500)
  .transform((value) => value || null)
  .nullish();
const params = z.strictObject({ id });
const listShape = { ...paginationShape, search };

const requisitionQuery = z.strictObject({
  ...listShape,
  status: z.enum(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
  orderable: flag,
});
const orderQuery = z.strictObject({
  ...listShape,
  status: z
    .enum([
      'DRAFT',
      'PENDING_APPROVAL',
      'APPROVED',
      'SENT',
      'PARTIALLY_RECEIVED',
      'COMPLETED',
      'CLOSED_SHORT',
      'CANCELLED',
    ])
    .optional(),
  receivable: flag,
});
const receiptQuery = z.strictObject({
  ...listShape,
  status: z.enum(['DRAFT', 'CONFIRMED', 'CANCELLED']).optional(),
});

const positive = decimal(14, 4, { positive: true });
const requisitionLines = z
  .array(z.strictObject({ materialId: id, requestedQuantity: positive, notes }))
  .min(1)
  .max(100);
const requisitionSchema = z.strictObject({ notes, items: requisitionLines });
const requisitionPatch = requisitionSchema.partial().refine(nonEmpty, 'Nothing to change');

const orderShape = {
  supplierId: id,
  orderDate: date,
  expectedDeliveryDate: date.nullish(),
  items: z
    .array(z.strictObject({ materialId: id, orderedQuantity: positive, unitPrice: decimal(16, 2) }))
    .min(1)
    .max(100),
};
const orderSchema = z.strictObject({ requisitionId: id, ...orderShape });
const orderPatch = z.strictObject(orderShape).partial().refine(nonEmpty, 'Nothing to change');
const reasonSchema = z.strictObject({ reason: text(500).optional() });

const receiptSchema = z.strictObject({
  purchaseOrderId: id,
  warehouseId: id,
  items: z
    .array(
      z.strictObject({
        purchaseOrderItemId: id,
        receivedQuantity: positive,
        acceptedQuantity: decimal(14, 4),
        rejectedQuantity: decimal(14, 4),
      }),
    )
    .min(1)
    .max(100),
});

const materialQuery = z.strictObject({ ...paginationShape, search });

type Query = { page: number; limit: number };

export function procurementRouter(db: Database, env: Env): Router {
  const router = Router();
  const auth = authenticate(db, env.JWT_ACCESS_SECRET);
  const may = (permission: PermissionKey) => [auth, requirePermission(permission)];
  /** For records a requester may reach without `procurement.read`; the service checks ownership. */
  const anyOf = (...permissions: PermissionKey[]): RequestHandler[] => [
    auth,
    (_req, res, next) => {
      if (!permissions.some((key) => currentUser(res).permissions.includes(key))) throw forbidden();
      next();
    },
  ];
  const actorOf = (req: Request, res: Response): ProcurementActor => {
    const user = currentUser(res);
    return { userId: user.id, permissions: user.permissions, req };
  };
  const input = <B = unknown, Q = unknown>(res: Response) =>
    validatedInput<{ body: B; query: Q; params: { id: string } }>(res);
  const paging = <T extends Query>({ page, limit, ...filters }: T) => ({
    ...filters,
    skip: (page - 1) * limit,
    take: limit,
  });
  const paged = (
    res: Response,
    { page, limit }: Query,
    result: { rows: object[]; totalRecords: number },
    message: string,
  ) => sendPage(res, result.rows, { page, limit, totalRecords: result.totalRecords }, message);

  router.get(
    '/procurement/material-options',
    ...may('procurement.request'),
    validate({ query: materialQuery }),
    async (_req, res) => {
      const { query } = input<unknown, z.infer<typeof materialQuery>>(res);
      const contains = query.search && { contains: query.search, mode: 'insensitive' as const };
      const where = {
        isActive: true,
        ...(contains && { OR: [{ materialCode: contains }, { name: contains }] }),
      };
      const [rows, totalRecords] = await db.$transaction([
        db.material.findMany({
          where,
          // Deliberately no cost or stock: requesting does not grant inventory access.
          select: { id: true, materialCode: true, name: true, unit: true },
          orderBy: { materialCode: 'asc' },
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        db.material.count({ where }),
      ]);
      paged(res, query, { rows, totalRecords }, 'Materials');
    },
  );

  const requisitionRoot = '/procurement/requisitions';
  const viewers = anyOf('procurement.read', 'procurement.request');
  const managers = anyOf('procurement.request', 'procurement.update');

  router.get(
    requisitionRoot,
    ...viewers,
    validate({ query: requisitionQuery }),
    async (req, res) => {
      const { query } = input<unknown, z.infer<typeof requisitionQuery>>(res);
      const result = await requisitions.listRequisitions(db, actorOf(req, res), paging(query));
      paged(res, query, result, 'Purchase requisitions');
    },
  );
  router.get(`${requisitionRoot}/:id`, ...viewers, validate({ params }), async (req, res) => {
    const found = await requisitions.getRequisition(db, actorOf(req, res), input(res).params.id);
    sendSuccess(res, found, 'Purchase requisition');
  });
  router.post(
    requisitionRoot,
    ...may('procurement.request'),
    validate({ body: requisitionSchema }),
    async (req, res) => {
      const { body } = input<z.infer<typeof requisitionSchema>>(res);
      const created = await requisitions.createRequisition(db, actorOf(req, res), body);
      sendSuccess(res, created, 'Requisition created', 201);
    },
  );
  router.patch(
    `${requisitionRoot}/:id`,
    ...managers,
    validate({ params, body: requisitionPatch }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof requisitionPatch>>(res);
      const updated = await requisitions.updateRequisition(db, actorOf(req, res), path.id, body);
      sendSuccess(res, updated, 'Requisition updated');
    },
  );
  const requisitionActions = {
    submit: managers,
    cancel: managers,
    approve: may('procurement.approve'),
    reject: may('procurement.approve'),
  };
  for (const [action, guards] of Object.entries(requisitionActions)) {
    router.post(
      `${requisitionRoot}/:id/${action}`,
      ...guards,
      validate({ params }),
      async (req, res) => {
        const result = await requisitions.actOnRequisition(
          db,
          actorOf(req, res),
          input(res).params.id,
          action as requisitions.RequisitionAction,
        );
        sendSuccess(res, result, 'Requisition updated');
      },
    );
  }

  const orderRoot = '/procurement/purchase-orders';
  router.get(
    orderRoot,
    ...may('procurement.read'),
    validate({ query: orderQuery }),
    async (_req, res) => {
      const { query } = input<unknown, z.infer<typeof orderQuery>>(res);
      paged(res, query, await orders.listOrders(db, paging(query)), 'Purchase orders');
    },
  );
  router.get(
    `${orderRoot}/:id`,
    ...may('procurement.read'),
    validate({ params }),
    async (_req, res) => {
      sendSuccess(res, await orders.getOrder(db, input(res).params.id), 'Purchase order');
    },
  );
  router.post(
    orderRoot,
    ...may('procurement.create'),
    validate({ body: orderSchema }),
    async (req, res) => {
      const { body } = input<z.infer<typeof orderSchema>>(res);
      const created = await orders.createOrder(db, actorOf(req, res), body);
      sendSuccess(res, created, 'Purchase order created', 201);
    },
  );
  router.patch(
    `${orderRoot}/:id`,
    ...may('procurement.update'),
    validate({ params, body: orderPatch }),
    async (req, res) => {
      const { params: path, body } = input<z.infer<typeof orderPatch>>(res);
      const updated = await orders.updateOrder(db, actorOf(req, res), path.id, body);
      sendSuccess(res, updated, 'Purchase order updated');
    },
  );
  const orderActions: Record<orders.OrderAction, PermissionKey> = {
    submit: 'procurement.update',
    approve: 'procurement.approve',
    send: 'procurement.update',
    cancel: 'procurement.update',
    'close-short': 'procurement.approve',
  };
  for (const [action, permission] of Object.entries(orderActions)) {
    router.post(
      `${orderRoot}/:id/${action}`,
      ...may(permission),
      // A request without a body is the same as an empty one.
      (req, _res, next) => {
        req.body ??= {};
        next();
      },
      validate({ params, body: reasonSchema }),
      async (req, res) => {
        const { params: path, body } = input<z.infer<typeof reasonSchema>>(res);
        const result = await orders.actOnOrder(
          db,
          actorOf(req, res),
          path.id,
          action as orders.OrderAction,
          body.reason,
        );
        sendSuccess(res, result, 'Purchase order updated');
      },
    );
  }

  const receiptRoot = '/procurement/goods-receipts';
  router.get(
    receiptRoot,
    ...may('procurement.read'),
    validate({ query: receiptQuery }),
    async (_req, res) => {
      const { query } = input<unknown, z.infer<typeof receiptQuery>>(res);
      paged(res, query, await receipts.listReceipts(db, paging(query)), 'Goods receipts');
    },
  );
  router.get(
    `${receiptRoot}/:id`,
    ...may('procurement.read'),
    validate({ params }),
    async (_req, res) => {
      sendSuccess(res, await receipts.getReceipt(db, input(res).params.id), 'Goods receipt');
    },
  );
  router.post(
    receiptRoot,
    ...may('procurement.receive'),
    validate({ body: receiptSchema }),
    async (req, res) => {
      const { body } = input<z.infer<typeof receiptSchema>>(res);
      const created = await receipts.createReceipt(db, actorOf(req, res), body);
      sendSuccess(res, created, 'Goods receipt created', 201);
    },
  );
  router.post(
    `${receiptRoot}/:id/confirm`,
    ...may('procurement.receive'),
    validate({ params }),
    async (req, res) => {
      const result = await receipts.confirmReceipt(db, actorOf(req, res), input(res).params.id);
      sendSuccess(
        res,
        { ...result.receipt, replayed: result.replayed },
        result.replayed ? 'Already confirmed' : 'Goods receipt confirmed',
      );
    },
  );
  router.post(
    `${receiptRoot}/:id/cancel`,
    ...may('procurement.receive'),
    validate({ params }),
    async (req, res) => {
      const result = await receipts.cancelReceipt(db, actorOf(req, res), input(res).params.id);
      sendSuccess(res, result, 'Goods receipt cancelled');
    },
  );

  return router;
}
