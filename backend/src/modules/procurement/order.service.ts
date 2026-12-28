import type { Prisma } from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { Decimal } from '../inventory/ledger.js';
import { invalid, lockRow, requireUsable } from '../master-data/references.js';
import {
  assertNotAuthor,
  audit,
  forbidden,
  materialInfo,
  nextNumber,
  notFound,
  requireStatus,
  transaction,
  userName,
  type ProcurementActor,
} from './common.js';

export interface OrderLine {
  materialId: string;
  orderedQuantity: string;
  unitPrice: string;
}

export interface OrderInput {
  requisitionId: string;
  supplierId: string;
  orderDate: Date;
  expectedDeliveryDate?: Date | null | undefined;
  items: OrderLine[];
}

/** Largest value DECIMAL(20,2) holds. */
const MAX_TOTAL = new Decimal('999999999999999999.99');

const include = {
  supplier: { select: { id: true, supplierCode: true, name: true } },
  requisition: { select: { id: true, requisitionNumber: true } },
  createdBy: userName,
  approvedBy: userName,
  closedBy: userName,
  cancelledBy: userName,
  items: { include: { material: materialInfo }, orderBy: { material: { materialCode: 'asc' } } },
  receipts: {
    select: { id: true, receiptNumber: true, status: true, receivedAt: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.PurchaseOrderInclude;

const load = (tx: DbClient, id: string) =>
  tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include });

export async function listOrders(
  db: Database,
  query: {
    skip: number;
    take: number;
    status?: Prisma.PurchaseOrderWhereInput['status'];
    search?: string | undefined;
    /** Sent orders that still expect goods. */
    receivable?: boolean | undefined;
  },
) {
  const contains = query.search && { contains: query.search, mode: 'insensitive' as const };
  const where: Prisma.PurchaseOrderWhereInput = {
    AND: [
      query.status ? { status: query.status } : {},
      query.receivable ? { status: { in: ['SENT', 'PARTIALLY_RECEIVED'] } } : {},
      contains ? { OR: [{ poNumber: contains }, { supplier: { name: contains } }] } : {},
    ],
  };
  const [rows, totalRecords] = await db.$transaction([
    db.purchaseOrder.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { poNumber: 'desc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.purchaseOrder.count({ where }),
  ]);
  return { rows, totalRecords };
}

export async function getOrder(db: Database, id: string) {
  const found = await db.purchaseOrder.findUnique({ where: { id }, include });
  if (!found) throw notFound('Purchase order');
  return found;
}

async function requireSupplier(tx: DbClient, supplierId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ is_active: boolean }[]>`
    SELECT is_active FROM suppliers WHERE id = ${supplierId}::uuid FOR SHARE`;
  if (!rows[0]) throw invalid('supplierId', 'Supplier does not exist');
  if (!rows[0].is_active) throw invalid('supplierId', 'Supplier is inactive');
}

/** Goods of an inactive material could not be accepted, so it is not ordered. */
async function requireMaterials(tx: DbClient, lines: { materialId: string }[]): Promise<void> {
  for (const materialId of lines.map((line) => line.materialId).sort()) {
    await requireUsable(tx, 'materials', materialId, 'items', 'Material');
  }
}

/** Order lines must be the requisition's materials in the requisition's quantities. */
function priceLines(
  requested: { materialId: string; requestedQuantity: Decimal }[],
  lines: OrderLine[],
) {
  const wanted = new Map(requested.map((line) => [line.materialId, line.requestedQuantity]));
  const matches =
    lines.length === wanted.size &&
    new Set(lines.map((line) => line.materialId)).size === lines.length &&
    lines.every((line) => wanted.get(line.materialId)?.equals(line.orderedQuantity));
  if (!matches) {
    throw invalid('items', 'Lines must match the materials and quantities of the requisition');
  }
  const total = lines
    .reduce(
      (sum, line) =>
        sum.plus(new Decimal(line.orderedQuantity).times(line.unitPrice).toDecimalPlaces(2)),
      new Decimal(0),
    )
    .toDecimalPlaces(2);
  if (total.greaterThan(MAX_TOTAL)) throw invalid('items', 'The order total is too large');
  return total;
}

function checkDates(orderDate: Date, expected: Date | null | undefined): void {
  if (expected && expected < orderDate) {
    throw invalid('expectedDeliveryDate', 'Expected delivery cannot be before the order date');
  }
}

export function createOrder(
  db: Database,
  actor: ProcurementActor,
  input: OrderInput,
  number?: string,
) {
  return transaction(db, async (tx) => {
    await lockRow(tx, 'purchase_requisitions', input.requisitionId);
    const requisition = await tx.purchaseRequisition.findUnique({
      where: { id: input.requisitionId },
      include: { items: true, purchaseOrder: true },
    });
    if (!requisition) throw invalid('requisitionId', 'Requisition does not exist');
    requireStatus(requisition, ['APPROVED'], 'order from a requisition');
    if (requisition.purchaseOrder) {
      throw new AppError(
        409,
        'DUPLICATE_RESOURCE',
        'This requisition already has a purchase order',
      );
    }
    await requireSupplier(tx, input.supplierId);
    checkDates(input.orderDate, input.expectedDeliveryDate);
    const totalAmount = priceLines(requisition.items, input.items);
    await requireMaterials(tx, input.items);
    const created = await tx.purchaseOrder.create({
      data: {
        poNumber: number ?? (await nextNumber(tx, 'PO')),
        supplierId: input.supplierId,
        requisitionId: input.requisitionId,
        orderDate: input.orderDate,
        expectedDeliveryDate: input.expectedDeliveryDate ?? null,
        totalAmount,
        createdById: actor.userId,
        items: { create: input.items },
      },
    });
    const result = await load(tx, created.id);
    await audit(tx, actor, 'CREATE', 'purchase_order', created.id, result);
    return result;
  });
}

/** Every change to an order, and to its receipts, takes this lock first. */
export async function lockOrder(tx: DbClient, id: string) {
  await lockRow(tx, 'purchase_orders', id);
  const order = await tx.purchaseOrder.findUnique({
    where: { id },
    include: { items: true, receipts: true, requisition: { include: { items: true } } },
  });
  if (!order) throw notFound('Purchase order');
  return order;
}

export function updateOrder(
  db: Database,
  actor: ProcurementActor,
  id: string,
  input: { [K in Exclude<keyof OrderInput, 'requisitionId'>]?: OrderInput[K] | undefined },
) {
  return transaction(db, async (tx) => {
    const current = await lockOrder(tx, id);
    requireStatus(current, ['DRAFT'], 'edit a purchase order');
    if (input.supplierId) await requireSupplier(tx, input.supplierId);
    checkDates(
      input.orderDate ?? current.orderDate,
      input.expectedDeliveryDate === undefined
        ? current.expectedDeliveryDate
        : input.expectedDeliveryDate,
    );
    const totalAmount = input.items && priceLines(current.requisition.items, input.items);
    await tx.purchaseOrder.update({
      where: { id },
      data: {
        updatedAt: new Date(),
        ...(input.supplierId && { supplierId: input.supplierId }),
        ...(input.orderDate && { orderDate: input.orderDate }),
        ...(input.expectedDeliveryDate !== undefined && {
          expectedDeliveryDate: input.expectedDeliveryDate,
        }),
        ...(input.items &&
          totalAmount && { totalAmount, items: { deleteMany: {}, create: input.items } }),
      },
    });
    const result = await load(tx, id);
    await audit(tx, actor, 'UPDATE', 'purchase_order', id, result);
    return result;
  });
}

export type OrderAction = 'submit' | 'approve' | 'send' | 'cancel' | 'close-short';

export function actOnOrder(
  db: Database,
  actor: ProcurementActor,
  id: string,
  action: OrderAction,
  reason?: string | null,
) {
  return transaction(db, async (tx) => {
    const current = await lockOrder(tx, id);
    const hasDraftReceipt = current.receipts.some((receipt) => receipt.status === 'DRAFT');
    const noDraftReceipt = () => {
      if (hasDraftReceipt) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          'Confirm or cancel the draft goods receipt first',
        );
      }
    };
    const now = new Date();
    let data: Prisma.PurchaseOrderUncheckedUpdateInput;

    switch (action) {
      case 'submit':
        requireStatus(current, ['DRAFT'], 'submit a purchase order');
        await requireSupplier(tx, current.supplierId);
        data = { status: 'PENDING_APPROVAL' };
        break;
      case 'approve':
        if (current.createdById === actor.userId) {
          throw forbidden('You cannot approve a purchase order you created');
        }
        requireStatus(current, ['PENDING_APPROVAL'], 'approve a purchase order');
        await assertNotAuthor(tx, actor, 'purchase_order', id);
        data = { status: 'APPROVED', approvedById: actor.userId, approvedAt: now };
        break;
      case 'send':
        requireStatus(current, ['APPROVED'], 'send a purchase order');
        await requireSupplier(tx, current.supplierId);
        await requireMaterials(tx, current.items);
        data = { status: 'SENT' };
        break;
      case 'cancel':
        requireStatus(
          current,
          ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'],
          'cancel a purchase order',
        );
        if (current.status === 'SENT') {
          if (!reason) throw invalid('reason', 'A reason is required to cancel a sent order');
          noDraftReceipt();
        }
        data = {
          status: 'CANCELLED',
          cancelledById: actor.userId,
          cancelledAt: now,
          cancelReason: reason ?? null,
        };
        break;
      case 'close-short':
        if (current.createdById === actor.userId) {
          throw forbidden('You cannot close a purchase order you created');
        }
        requireStatus(current, ['PARTIALLY_RECEIVED'], 'close a purchase order short');
        if (!reason) throw invalid('reason', 'A reason is required');
        noDraftReceipt();
        data = {
          status: 'CLOSED_SHORT',
          closedById: actor.userId,
          closedAt: now,
          closeReason: reason,
        };
        break;
    }

    await tx.purchaseOrder.update({ where: { id }, data });
    const result = await load(tx, id);
    await audit(tx, actor, action.toUpperCase().replace('-', '_'), 'purchase_order', id, {
      from: current.status,
      to: result.status,
      reason: reason ?? null,
    });
    return result;
  });
}
