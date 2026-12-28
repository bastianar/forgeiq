import type { Prisma, Priority } from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import {
  nextNumber,
  notFound,
  requireStatus,
  transaction,
  type PermittedActor,
} from '../../shared/db/workflow.js';
import { AppError } from '../../shared/errors/app-error.js';
import { Decimal, lockBalances } from '../inventory/ledger.js';
import { releaseReservations, reserveStocks } from '../inventory/reservation.service.js';
import { invalid, lockRow, requireUsable } from '../master-data/references.js';
import { audit } from './common.js';

export interface OrderInput {
  productId: string;
  bomId: string;
  productionLineId: string;
  outputWarehouseId: string;
  targetQuantity: string;
  plannedStartDate: Date;
  plannedEndDate: Date;
  priority: Priority;
}

export interface AllocationInput {
  productionLineScheduleId: string;
  plannedQuantity: string;
}

const materialInfo = {
  select: { id: true, materialCode: true, name: true, unit: true },
} as const;

const include = {
  product: { select: { id: true, sku: true, name: true, unit: true } },
  bom: { select: { id: true, version: true } },
  productionLine: { select: { id: true, lineCode: true, name: true } },
  outputWarehouse: { select: { id: true, warehouseCode: true, name: true } },
  createdBy: { select: { id: true, fullName: true } },
  allocations: {
    orderBy: { sequence: 'asc' },
    include: {
      schedule: {
        select: {
          id: true,
          workDate: true,
          status: true,
          plannedStartAt: true,
          plannedEndAt: true,
          shift: { select: { name: true } },
        },
      },
    },
  },
  results: {
    orderBy: { createdAt: 'asc' },
    include: { batch: { select: { id: true, batchNumber: true } } },
  },
  consumptions: {
    orderBy: { createdAt: 'asc' },
    include: { material: materialInfo },
  },
  reservations: {
    include: {
      item: { select: { materialId: true, material: materialInfo } },
      warehouse: { select: { id: true, warehouseCode: true, name: true } },
    },
    orderBy: [{ item: { material: { materialCode: 'asc' } } }, { warehouseId: 'asc' }],
  },
} satisfies Prisma.ProductionOrderInclude;

const load = (tx: DbClient, id: string) =>
  tx.productionOrder.findUniqueOrThrow({ where: { id }, include });

/** Material needed for the whole target, waste included, rounded up to 4 decimals. */
export async function requirements(tx: DbClient, bomId: string, target: Decimal | string) {
  const items = await tx.bomItem.findMany({
    where: { bomId },
    include: { material: materialInfo },
    orderBy: { material: { materialCode: 'asc' } },
  });
  return items.map((item) => ({
    material: item.material,
    required: new Decimal(target)
      .times(item.quantityRequired)
      .times(item.wastePercentage.dividedBy(100).plus(1))
      .toDecimalPlaces(4, Decimal.ROUND_UP),
  }));
}

export async function listOrders(
  db: Database,
  query: {
    skip: number;
    take: number;
    status?: Prisma.ProductionOrderWhereInput['status'];
    priority?: Priority | undefined;
    productionLineId?: string | undefined;
    search?: string | undefined;
  },
) {
  const contains = query.search && { contains: query.search, mode: 'insensitive' as const };
  const where: Prisma.ProductionOrderWhereInput = {
    ...(query.status && { status: query.status }),
    ...(query.priority && { priority: query.priority }),
    ...(query.productionLineId && { productionLineId: query.productionLineId }),
    ...(contains && { OR: [{ orderNumber: contains }, { product: { name: contains } }] }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.productionOrder.findMany({
      where,
      include: {
        product: include.product,
        productionLine: include.productionLine,
        results: { select: { producedQuantity: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { orderNumber: 'desc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.productionOrder.count({ where }),
  ]);
  return {
    rows: rows.map(({ results, ...order }) => ({
      ...order,
      producedQuantity: results.reduce((sum, r) => sum.plus(r.producedQuantity), new Decimal(0)),
    })),
    totalRecords,
  };
}

export async function getOrder(db: Database, id: string) {
  const order = await db.productionOrder.findUnique({ where: { id }, include });
  if (!order) throw notFound('Production order');
  const needed = await requirements(db, order.bomId, order.targetQuantity);
  const stock = await db.inventoryBalance.findMany({
    where: {
      status: 'AVAILABLE',
      item: { materialId: { in: needed.map((line) => line.material.id) } },
      warehouse: { isActive: true },
    },
    include: { item: { select: { materialId: true } } },
  });
  return {
    ...order,
    requirements: needed.map((line) => ({
      ...line,
      /** Unreserved AVAILABLE stock across active warehouses. */
      available: stock
        .filter((balance) => balance.item.materialId === line.material.id)
        .reduce((sum, b) => sum.plus(b.quantityOnHand).minus(b.quantityReserved), new Decimal(0)),
    })),
  };
}

async function checkReferences(tx: DbClient, order: Omit<OrderInput, 'priority'>) {
  await requireUsable(tx, 'products', order.productId, 'productId', 'Product');
  await requireUsable(tx, 'bom_headers', order.bomId, 'bomId', 'BOM');
  await requireUsable(
    tx,
    'production_lines',
    order.productionLineId,
    'productionLineId',
    'Production line',
  );
  await requireUsable(tx, 'warehouses', order.outputWarehouseId, 'outputWarehouseId', 'Warehouse');
  const bom = await tx.bomHeader.findUniqueOrThrow({
    where: { id: order.bomId },
    include: { _count: { select: { items: true } } },
  });
  if (bom.productId !== order.productId) throw invalid('bomId', 'This BOM is for another product');
  if (bom._count.items === 0) throw invalid('bomId', 'This BOM has no materials');
  if (order.plannedEndDate < order.plannedStartDate) {
    throw invalid('plannedEndDate', 'The end date cannot be before the start date');
  }
}

export function createOrder(
  db: Database,
  actor: PermittedActor,
  input: OrderInput,
  number?: string,
) {
  return transaction(db, async (tx) => {
    await checkReferences(tx, input);
    const created = await tx.productionOrder.create({
      data: {
        ...input,
        orderNumber: number ?? (await nextNumber(tx, 'MO')),
        createdById: actor.userId,
      },
    });
    const result = await load(tx, created.id);
    await audit(tx, actor, 'CREATE', 'production_order', created.id, result);
    return result;
  });
}

/** Every change to an order, its stock and its output takes this lock first. */
export async function lockOrder(tx: DbClient, id: string) {
  await lockRow(tx, 'production_orders', id);
  const order = await tx.productionOrder.findUnique({
    where: { id },
    include: { allocations: true, reservations: true },
  });
  if (!order) throw notFound('Production order');
  return order;
}

export function updateOrder(
  db: Database,
  actor: PermittedActor,
  id: string,
  input: { [K in keyof OrderInput]?: OrderInput[K] | undefined },
) {
  return transaction(db, async (tx) => {
    const current = await lockOrder(tx, id);
    requireStatus(current, ['DRAFT'], 'edit a production order');
    const changes = Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== undefined),
    ) as Partial<OrderInput>;
    await checkReferences(tx, {
      ...current,
      targetQuantity: current.targetQuantity.toString(),
      ...changes,
    });
    await tx.productionOrder.update({
      where: { id },
      data: {
        ...changes,
        updatedAt: new Date(),
        // Schedules of the old line no longer apply.
        ...(changes.productionLineId &&
          changes.productionLineId !== current.productionLineId && {
            allocations: { deleteMany: {} },
          }),
      },
    });
    const result = await load(tx, id);
    await audit(tx, actor, 'UPDATE', 'production_order', id, result);
    return result;
  });
}

interface Allocatable {
  id: string;
  productionLineId: string;
  targetQuantity: Decimal;
}

/**
 * A draft only needs usable schedules of its own line. A planned order also
 * needs confirmed ones, quantities that sum to the target, and room on each.
 */
async function checkAllocations(
  tx: DbClient,
  order: Allocatable,
  allocations: AllocationInput[],
  planned: boolean,
): Promise<void> {
  const ids = allocations.map((allocation) => allocation.productionLineScheduleId);
  if (new Set(ids).size !== ids.length) {
    throw invalid('allocations', 'Each schedule can appear only once');
  }
  // A fixed order, so two planners cannot deadlock on the schedule locks.
  for (const scheduleId of [...ids].sort())
    await lockRow(tx, 'production_line_schedules', scheduleId);
  const schedules = await tx.productionLineSchedule.findMany({
    where: { id: { in: ids } },
    include: {
      productionLine: true,
      allocations: {
        where: {
          productionOrderId: { not: order.id },
          productionOrder: { status: { in: ['PLANNED', 'IN_PROGRESS', 'COMPLETED'] } },
        },
      },
    },
  });
  for (const allocation of allocations) {
    const schedule = schedules.find((row) => row.id === allocation.productionLineScheduleId);
    if (!schedule || schedule.productionLineId !== order.productionLineId) {
      throw invalid('allocations', "Choose schedules of the order's production line");
    }
    if (schedule.status === 'CANCELLED') throw invalid('allocations', 'A schedule is cancelled');
    if (!planned) continue;
    if (schedule.status !== 'CONFIRMED') {
      throw new AppError(
        409,
        'PRODUCTION_ORDER_CONFLICT',
        'Confirm every allocated schedule first',
      );
    }
    const used = schedule.allocations.reduce(
      (sum, row) => sum.plus(row.plannedQuantity),
      new Decimal(allocation.plannedQuantity),
    );
    if (used.greaterThan(schedule.productionLine.capacityPerShift)) {
      throw new AppError(
        409,
        'PRODUCTION_ORDER_CONFLICT',
        'A schedule would exceed the line capacity',
        {
          capacity: schedule.productionLine.capacityPerShift.toString(),
          requested: used.toString(),
        },
      );
    }
  }
  if (!planned) return;
  const total = allocations.reduce((sum, a) => sum.plus(a.plannedQuantity), new Decimal(0));
  if (!total.equals(order.targetQuantity)) {
    throw invalid(
      'allocations',
      `Allocated ${total.toString()} of a target of ${order.targetQuantity.toString()}`,
    );
  }
}

export function replaceAllocations(
  db: Database,
  actor: PermittedActor,
  id: string,
  allocations: AllocationInput[],
) {
  return transaction(db, async (tx) => {
    const order = await lockOrder(tx, id);
    requireStatus(order, ['DRAFT', 'PLANNED'], 'reallocate a production order');
    await checkAllocations(tx, order, allocations, order.status === 'PLANNED');
    await tx.productionOrder.update({
      where: { id },
      data: {
        updatedAt: new Date(),
        allocations: {
          deleteMany: {},
          create: allocations.map((allocation, index) => ({
            ...allocation,
            sequence: index + 1,
          })),
        },
      },
    });
    const result = await load(tx, id);
    await audit(tx, actor, 'ALLOCATE', 'production_order', id, result.allocations);
    return result;
  });
}

/**
 * Picks the warehouses to reserve from: the output warehouse first, then the
 * fullest. Either every material is covered or nothing is reserved.
 */
async function reserveMaterials(
  tx: DbClient,
  actor: PermittedActor,
  order: { id: string; bomId: string; targetQuantity: Decimal; outputWarehouseId: string },
): Promise<void> {
  const needed = await requirements(tx, order.bomId, order.targetQuantity);
  const materialIds = needed.map((line) => line.material.id);
  const items = await tx.inventoryItem.findMany({ where: { materialId: { in: materialIds } } });
  const where = {
    status: 'AVAILABLE' as const,
    inventoryItemId: { in: items.map((item) => item.id) },
    warehouse: { isActive: true },
  };
  await lockBalances(tx, await tx.inventoryBalance.findMany({ where }));
  const balances = await tx.inventoryBalance.findMany({ where });

  const lines = [];
  const shortages = [];
  for (const { material, required } of needed) {
    const itemId = items.find((item) => item.materialId === material.id)!.id;
    const free = balances
      .filter((balance) => balance.inventoryItemId === itemId)
      .map((balance) => ({
        warehouseId: balance.warehouseId,
        quantity: balance.quantityOnHand.minus(balance.quantityReserved),
      }))
      .filter((balance) => balance.quantity.greaterThan(0))
      .sort(
        (a, b) =>
          Number(b.warehouseId === order.outputWarehouseId) -
            Number(a.warehouseId === order.outputWarehouseId) || b.quantity.comparedTo(a.quantity),
      );
    let left = required;
    for (const balance of free) {
      if (left.isZero()) break;
      const take = Decimal.min(left, balance.quantity);
      lines.push({
        itemId,
        warehouseId: balance.warehouseId,
        productionOrderId: order.id,
        quantity: take.toFixed(),
      });
      left = left.minus(take);
    }
    if (left.greaterThan(0)) {
      shortages.push({
        materialCode: material.materialCode,
        required: required.toString(),
        available: required.minus(left).toString(),
      });
    }
  }
  if (shortages.length > 0) {
    const summary = shortages
      .map((s) => `${s.materialCode} needs ${s.required}, has ${s.available}`)
      .join('; ');
    throw new AppError(
      409,
      'INSUFFICIENT_STOCK',
      `Not enough available material: ${summary}`,
      shortages,
    );
  }
  await reserveStocks(tx, actor, lines);
}

export type OrderAction = 'plan' | 'start' | 'complete' | 'cancel';

export function actOnOrder(
  db: Database,
  actor: PermittedActor,
  id: string,
  action: OrderAction,
  occurredAt: Date = new Date(),
) {
  return transaction(db, async (tx) => {
    const current = await lockOrder(tx, id);
    let data: Prisma.ProductionOrderUncheckedUpdateInput;
    const release = () =>
      releaseReservations(
        tx,
        actor,
        current.reservations
          .filter((r) => r.status === 'ACTIVE' || r.status === 'PARTIALLY_CONSUMED')
          .map((r) => r.id),
      );

    switch (action) {
      case 'plan': {
        requireStatus(current, ['DRAFT'], 'plan a production order');
        await checkReferences(tx, {
          ...current,
          targetQuantity: current.targetQuantity.toString(),
        });
        await checkAllocations(
          tx,
          current,
          current.allocations.map((a) => ({
            productionLineScheduleId: a.productionLineScheduleId,
            plannedQuantity: a.plannedQuantity.toString(),
          })),
          true,
        );
        await reserveMaterials(tx, actor, current);
        data = { status: 'PLANNED' };
        break;
      }
      case 'start': {
        requireStatus(current, ['PLANNED'], 'start a production order');
        await requireUsable(
          tx,
          'production_lines',
          current.productionLineId,
          'productionLineId',
          'Production line',
        );
        // Held until commit, so a schedule cannot change while the order starts.
        for (const scheduleId of current.allocations
          .map((x) => x.productionLineScheduleId)
          .sort()) {
          await lockRow(tx, 'production_line_schedules', scheduleId);
        }
        const unconfirmed = await tx.productionOrderScheduleAllocation.count({
          where: { productionOrderId: id, schedule: { status: { not: 'CONFIRMED' } } },
        });
        if (unconfirmed > 0) {
          throw new AppError(
            409,
            'PRODUCTION_ORDER_CONFLICT',
            'An allocated schedule is not confirmed',
          );
        }
        const down = await tx.machine.findFirst({
          where: {
            productionLineId: current.productionLineId,
            isActive: true,
            status: { in: ['MAINTENANCE', 'BREAKDOWN'] },
          },
        });
        if (down) {
          throw new AppError(
            409,
            'INVALID_STATUS_TRANSITION',
            `Machine ${down.machineCode} on this line is not ready`,
          );
        }
        data = { status: 'IN_PROGRESS', actualStartAt: occurredAt };
        break;
      }
      case 'complete':
        requireStatus(current, ['IN_PROGRESS'], 'complete a production order');
        await release();
        data = { status: 'COMPLETED', actualEndAt: occurredAt };
        break;
      case 'cancel':
        requireStatus(current, ['DRAFT', 'PLANNED'], 'cancel a production order');
        await release();
        data = { status: 'CANCELLED' };
        break;
    }

    await tx.productionOrder.update({ where: { id }, data });
    const result = await load(tx, id);
    await audit(tx, actor, action.toUpperCase(), 'production_order', id, {
      from: current.status,
      to: result.status,
    });
    return result;
  });
}
