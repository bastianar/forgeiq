import { Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../shared/db/prisma.js';

interface Page {
  page: number;
  limit: number;
}

const offset = ({ page, limit }: Page) => ({ skip: (page - 1) * limit, take: limit });

/** Catalogue fields of an inventory item, whichever table they come from. */
export const itemSelect = {
  id: true,
  itemType: true,
  material: { select: { materialCode: true, name: true, unit: true } },
  product: { select: { sku: true, name: true, unit: true } },
} as const;

type ItemRow = Prisma.InventoryItemGetPayload<{ select: typeof itemSelect }>;

export function itemDto({ id, itemType, material, product }: ItemRow) {
  const source = material ?? product!;
  return {
    id,
    itemType,
    code: material?.materialCode ?? product!.sku,
    name: source.name,
    unit: source.unit,
  };
}

const itemSearch = (search: string): Prisma.InventoryItemWhereInput => {
  const contains = { contains: search, mode: 'insensitive' as const };
  return {
    OR: [
      { material: { OR: [{ materialCode: contains }, { name: contains }] } },
      { product: { OR: [{ sku: contains }, { name: contains }] } },
    ],
  };
};

/** One row per item with its stock totals over all warehouses. */
const ITEM_STOCK = Prisma.sql`
  SELECT i.id, i.item_type::text AS item_type,
    COALESCE(m.material_code, p.sku) AS code,
    COALESCE(m.name, p.name) AS name,
    COALESCE(m.unit, p.unit) AS unit,
    COALESCE(m.is_active, p.is_active) AS is_active,
    COALESCE(m.unit_cost, p.standard_cost) AS cost,
    m.minimum_stock,
    COALESCE(SUM(b.quantity_on_hand), 0) AS on_hand,
    COALESCE(SUM(b.quantity_on_hand) FILTER (WHERE b.status = 'AVAILABLE'), 0) AS available_on_hand,
    COALESCE(SUM(b.quantity_reserved), 0) AS reserved
  FROM inventory_items i
  LEFT JOIN materials m ON m.id = i.material_id
  LEFT JOIN products p ON p.id = i.product_id
  LEFT JOIN inventory_balances b ON b.inventory_item_id = i.id
  GROUP BY i.id, m.id, p.id`;

/** Active materials whose issuable quantity is under their minimum. */
const LOW_STOCK = Prisma.sql`(is_active AND minimum_stock IS NOT NULL AND available_on_hand - reserved < minimum_stock)`;

interface StockRow {
  id: string;
  item_type: string;
  code: string;
  name: string;
  unit: string;
  is_active: boolean;
  minimum_stock: Prisma.Decimal | null;
  on_hand: Prisma.Decimal;
  available_on_hand: Prisma.Decimal;
  reserved: Prisma.Decimal;
  low_stock: boolean;
}

export async function listItems(
  db: Database,
  query: Page & {
    search?: string | undefined;
    itemType?: string | undefined;
    lowStock?: boolean | undefined;
  },
) {
  const conditions = [Prisma.sql`TRUE`];
  if (query.search) {
    // Escaped so that % and _ are searched for literally.
    const pattern = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
    conditions.push(Prisma.sql`(code ILIKE ${pattern} OR name ILIKE ${pattern})`);
  }
  if (query.itemType) conditions.push(Prisma.sql`item_type = ${query.itemType}`);
  if (query.lowStock) conditions.push(LOW_STOCK);
  const where = Prisma.join(conditions, ' AND ');
  const { skip, take } = offset(query);
  const [rows, count] = await db.$transaction([
    db.$queryRaw<StockRow[]>`
      SELECT *, ${LOW_STOCK} AS low_stock FROM (${ITEM_STOCK}) s
      WHERE ${where} ORDER BY code, id LIMIT ${take} OFFSET ${skip}`,
    db.$queryRaw<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM (${ITEM_STOCK}) s WHERE ${where}`,
  ]);
  return {
    totalRecords: count[0]!.total,
    rows: rows.map((row) => ({
      id: row.id,
      itemType: row.item_type,
      code: row.code,
      name: row.name,
      unit: row.unit,
      isActive: row.is_active,
      minimumStock: row.minimum_stock,
      quantityOnHand: row.on_hand,
      availableOnHand: row.available_on_hand,
      quantityReserved: row.reserved,
      quantityAvailable: row.available_on_hand.minus(row.reserved),
      lowStock: row.low_stock,
    })),
  };
}

/** Stock value in IDR (quantity × unit or standard cost) and low-stock materials. */
export async function summary(db: Database) {
  const [byWarehouse, lowStock] = await db.$transaction([
    db.$queryRaw<
      {
        warehouse_id: string;
        warehouse_code: string;
        name: string;
        status: string;
        value: Prisma.Decimal;
        reserved_value: Prisma.Decimal;
      }[]
    >`
      SELECT w.id AS warehouse_id, w.warehouse_code, w.name, b.status::text AS status,
        ROUND(SUM(b.quantity_on_hand * COALESCE(m.unit_cost, p.standard_cost)), 2) AS value,
        ROUND(SUM(b.quantity_reserved * COALESCE(m.unit_cost, p.standard_cost)), 2) AS reserved_value
      FROM inventory_balances b
      JOIN warehouses w ON w.id = b.warehouse_id
      JOIN inventory_items i ON i.id = b.inventory_item_id
      LEFT JOIN materials m ON m.id = i.material_id
      LEFT JOIN products p ON p.id = i.product_id
      WHERE b.quantity_on_hand > 0
      GROUP BY w.id, b.status
      ORDER BY w.warehouse_code, b.status`,
    db.$queryRaw<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM (${ITEM_STOCK}) s WHERE ${LOW_STOCK}`,
  ]);
  const zero = new Prisma.Decimal(0);
  const total = (rows: typeof byWarehouse) => rows.reduce((sum, r) => sum.plus(r.value), zero);
  const available = byWarehouse.filter((r) => r.status === 'AVAILABLE');
  return {
    currency: 'IDR',
    inventoryValue: total(byWarehouse),
    availableValue: total(available),
    issuableValue: available.reduce((sum, r) => sum.minus(r.reserved_value), total(available)),
    lowStockCount: lowStock[0]!.total,
    byWarehouse: byWarehouse.map((r) => ({
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.name,
      status: r.status,
      value: r.value,
    })),
  };
}

export async function listBalances(
  db: Database,
  query: Page & {
    search?: string | undefined;
    itemId?: string | undefined;
    warehouseId?: string | undefined;
    status?: Prisma.InventoryBalanceWhereInput['status'];
  },
) {
  const where: Prisma.InventoryBalanceWhereInput = {
    // Emptied buckets stay in the table but are not stock.
    quantityOnHand: { gt: 0 },
    ...(query.itemId && { inventoryItemId: query.itemId }),
    ...(query.warehouseId && { warehouseId: query.warehouseId }),
    ...(query.status && { status: query.status }),
    ...(query.search && { item: itemSearch(query.search) }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.inventoryBalance.findMany({
      where,
      include: {
        item: { select: itemSelect },
        warehouse: { select: { id: true, warehouseCode: true, name: true } },
      },
      orderBy: [
        { item: { material: { materialCode: 'asc' } } },
        { item: { product: { sku: 'asc' } } },
        { warehouse: { warehouseCode: 'asc' } },
        { status: 'asc' },
      ],
      ...offset(query),
    }),
    db.inventoryBalance.count({ where }),
  ]);
  return {
    totalRecords,
    rows: rows.map(({ id, status, item, warehouse, quantityOnHand, quantityReserved }) => ({
      id,
      status,
      item: itemDto(item),
      warehouse,
      quantityOnHand,
      quantityReserved,
      quantityAvailable:
        status === 'AVAILABLE' ? quantityOnHand.minus(quantityReserved) : new Prisma.Decimal(0),
    })),
  };
}

export async function listTransactions(
  db: Database,
  query: Page & {
    search?: string | undefined;
    itemId?: string | undefined;
    warehouseId?: string | undefined;
    type?: Prisma.InventoryTransactionWhereInput['transactionType'];
    from?: Date | undefined;
    before?: Date | undefined;
    sortOrder: 'asc' | 'desc';
  },
) {
  const where: Prisma.InventoryTransactionWhereInput = {
    ...(query.itemId && { inventoryItemId: query.itemId }),
    ...(query.warehouseId && { warehouseId: query.warehouseId }),
    ...(query.type && { transactionType: query.type }),
    ...(query.search && { item: itemSearch(query.search) }),
    createdAt: {
      ...(query.from && { gte: query.from }),
      ...(query.before && { lt: query.before }),
    },
  };
  const [rows, totalRecords] = await db.$transaction([
    db.inventoryTransaction.findMany({
      where,
      include: {
        item: { select: itemSelect },
        warehouse: { select: { id: true, warehouseCode: true, name: true } },
        createdBy: { select: { id: true, fullName: true } },
      },
      orderBy: [{ createdAt: query.sortOrder }, { id: 'asc' }],
      ...offset(query),
    }),
    db.inventoryTransaction.count({ where }),
  ]);
  return {
    totalRecords,
    // The idempotency key is the caller's; JSON drops undefined members.
    rows: rows.map(({ item, ...row }) => ({
      ...row,
      idempotencyKey: undefined,
      item: itemDto(item),
    })),
  };
}

export async function listReservations(
  db: Database,
  query: Page & {
    itemId?: string | undefined;
    warehouseId?: string | undefined;
    status?: Prisma.InventoryReservationWhereInput['status'];
  },
) {
  const where: Prisma.InventoryReservationWhereInput = {
    ...(query.itemId && { inventoryItemId: query.itemId }),
    ...(query.warehouseId && { warehouseId: query.warehouseId }),
    ...(query.status && { status: query.status }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.inventoryReservation.findMany({
      where,
      include: {
        item: { select: itemSelect },
        warehouse: { select: { id: true, warehouseCode: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...offset(query),
    }),
    db.inventoryReservation.count({ where }),
  ]);
  return {
    totalRecords,
    rows: rows.map(({ item, ...row }) => ({
      ...row,
      item: itemDto(item),
      outstandingQuantity: row.reservedQuantity
        .minus(row.consumedQuantity)
        .minus(row.releasedQuantity),
    })),
  };
}
