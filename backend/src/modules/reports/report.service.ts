import type { Database } from '../../shared/db/prisma.js';
import type { PermissionKey } from '../../shared/constants/permissions.js';
import { Decimal } from '../inventory/ledger.js';
import { toDate } from '../master-data/fields.js';
import { instants, type Period } from './period.js';

export type Cell = string | number | null;
export type Row = Record<string, Cell>;

export interface ReportFilters {
  period: Period;
  search?: string | undefined;
}

export interface Column {
  key: string;
  label: string;
  /** Sorted and written as a number. */
  numeric?: true;
}

export interface Report {
  permission: PermissionKey;
  /** False for reports of the present state, where dates would mislead. */
  dated: boolean;
  columns: Column[];
  load: (db: Database, filters: ReportFilters) => Promise<Row[]>;
}

const zero = new Decimal(0);
const text = (key: string, label: string): Column => ({ key, label });
const num = (key: string, label: string): Column => ({ key, label, numeric: true });
const sum = (values: Decimal[]) => values.reduce((total, value) => total.plus(value), zero);
const matches = (search: string) => ({ contains: search, mode: 'insensitive' as const });

export const REPORTS = {
  production: {
    permission: 'production.read',
    dated: true,
    columns: [
      text('orderNumber', 'Order'),
      text('product', 'Product'),
      text('line', 'Line'),
      text('status', 'Status'),
      text('plannedStart', 'Planned start'),
      num('target', 'Target'),
      num('produced', 'Produced'),
    ],
    load: async (db, { period, search }) => {
      const orders = await db.productionOrder.findMany({
        where: {
          plannedStartDate: { gte: period.from, lte: period.to },
          ...(search && {
            OR: [{ orderNumber: matches(search) }, { product: { name: matches(search) } }],
          }),
        },
        include: { product: true, productionLine: true, results: true },
      });
      return orders.map((order) => ({
        orderNumber: order.orderNumber,
        product: order.product.name,
        line: order.productionLine.lineCode,
        status: order.status,
        plannedStart: toDate(order.plannedStartDate),
        target: order.targetQuantity.toString(),
        produced: sum(order.results.map((r) => r.producedQuantity)).toString(),
      }));
    },
  },
  inventory: {
    permission: 'inventory.read',
    dated: false,
    columns: [
      text('code', 'Code'),
      text('name', 'Item'),
      text('warehouse', 'Warehouse'),
      text('status', 'Status'),
      num('onHand', 'On hand'),
      num('reserved', 'Reserved'),
      num('unitCost', 'Unit cost (IDR)'),
      num('value', 'Value (IDR)'),
    ],
    load: async (db, { search }) => {
      const balances = await db.inventoryBalance.findMany({
        where: { quantityOnHand: { gt: 0 } },
        include: { warehouse: true, item: { include: { material: true, product: true } } },
      });
      const needle = search?.toLowerCase();
      return balances
        .map(({ item, warehouse, ...balance }) => {
          const cost = item.material?.unitCost ?? item.product!.standardCost;
          return {
            code: item.material?.materialCode ?? item.product!.sku,
            name: item.material?.name ?? item.product!.name,
            warehouse: warehouse.warehouseCode,
            status: balance.status,
            onHand: balance.quantityOnHand.toString(),
            reserved: balance.quantityReserved.toString(),
            unitCost: cost.toFixed(2),
            value: balance.quantityOnHand.times(cost).toFixed(2),
          };
        })
        .filter((row) => !needle || `${row.code} ${row.name}`.toLowerCase().includes(needle));
    },
  },
  quality: {
    permission: 'quality.read',
    dated: true,
    columns: [
      text('batchNumber', 'Batch'),
      text('product', 'Product'),
      text('productionDate', 'Produced on'),
      num('produced', 'Produced'),
      num('passed', 'Passed'),
      num('quarantined', 'Quarantined'),
      num('unresolved', 'Unresolved'),
    ],
    load: async (db, { period, search }) => {
      const batches = await db.productionBatch.findMany({
        where: {
          productionDate: { gte: period.from, lte: period.to },
          ...(search && {
            OR: [{ batchNumber: matches(search) }, { product: { name: matches(search) } }],
          }),
        },
        include: { product: true, inspections: { where: { status: { not: 'PENDING' } } } },
      });
      return batches.map((batch) => {
        const passed = sum(batch.inspections.map((i) => i.passedQuantity));
        const failed = sum(batch.inspections.map((i) => i.failedQuantity));
        return {
          batchNumber: batch.batchNumber,
          product: batch.product.name,
          productionDate: toDate(batch.productionDate),
          produced: batch.quantityProduced.toString(),
          passed: passed.toString(),
          quarantined: failed.toString(),
          unresolved: batch.quantityProduced.minus(passed).minus(failed).toString(),
        };
      });
    },
  },
  maintenance: {
    permission: 'maintenance.read',
    dated: true,
    columns: [
      text('workOrderNumber', 'Work order'),
      text('machine', 'Machine'),
      text('title', 'Title'),
      text('type', 'Type'),
      text('status', 'Status'),
      text('scheduledDate', 'Scheduled'),
      num('downtimeMinutes', 'Downtime (min)'),
    ],
    load: async (db, { period, search }) => {
      const { start, end } = instants(period);
      const orders = await db.maintenanceWorkOrder.findMany({
        where: {
          // Unscheduled requests belong to the day they were raised.
          OR: [
            { scheduledDate: { gte: period.from, lte: period.to } },
            { scheduledDate: null, createdAt: { gte: start, lt: end } },
          ],
          ...(search && {
            AND: {
              OR: [
                { workOrderNumber: matches(search) },
                { title: matches(search) },
                { machine: { machineCode: matches(search) } },
              ],
            },
          }),
        },
        include: { machine: true, downtime: true },
      });
      const now = Date.now();
      return orders.map((order) => ({
        workOrderNumber: order.workOrderNumber,
        machine: order.machine.machineCode,
        title: order.title,
        type: order.maintenanceType,
        status: order.status,
        scheduledDate: order.scheduledDate ? toDate(order.scheduledDate) : null,
        // An open downtime has no duration yet; count it up to now.
        downtimeMinutes: sum(
          order.downtime.map(
            (d) => d.durationMinutes ?? new Decimal(now - d.startTime.getTime()).dividedBy(60_000),
          ),
        )
          .toDecimalPlaces(0)
          .toString(),
      }));
    },
  },
  procurement: {
    permission: 'procurement.read',
    dated: true,
    columns: [
      text('poNumber', 'Purchase order'),
      text('supplier', 'Supplier'),
      text('status', 'Status'),
      text('orderDate', 'Ordered on'),
      text('expectedDeliveryDate', 'Expected'),
      num('total', 'Total (IDR)'),
    ],
    load: async (db, { period, search }) => {
      const orders = await db.purchaseOrder.findMany({
        where: {
          orderDate: { gte: period.from, lte: period.to },
          ...(search && {
            OR: [{ poNumber: matches(search) }, { supplier: { name: matches(search) } }],
          }),
        },
        include: { supplier: true },
      });
      return orders.map((order) => ({
        poNumber: order.poNumber,
        supplier: order.supplier.name,
        status: order.status,
        orderDate: toDate(order.orderDate),
        expectedDeliveryDate: order.expectedDeliveryDate
          ? toDate(order.expectedDeliveryDate)
          : null,
        total: order.totalAmount.toFixed(2),
      }));
    },
  },
} satisfies Record<string, Report>;

export type ReportType = keyof typeof REPORTS;

/** Volumes are bounded by the period, so sorting happens here for every report alike. */
export function sortRows(report: Report, rows: Row[], sortBy: string, order: 'asc' | 'desc') {
  const column = report.columns.find((c) => c.key === sortBy)!;
  const direction = order === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = a[column.key];
    const right = b[column.key];
    const compared = column.numeric
      ? Number(left ?? 0) - Number(right ?? 0)
      : String(left ?? '').localeCompare(String(right ?? ''));
    return (
      compared * direction ||
      String(a[report.columns[0]!.key]).localeCompare(String(b[report.columns[0]!.key]))
    );
  });
}

/** RFC 4180, with text that a spreadsheet would run as a formula made literal. */
export function toCsv(report: Report, rows: Row[]): string {
  const cell = (value: Cell, numeric?: true) => {
    let out = value === null ? '' : String(value);
    if (!numeric && /^[=+\-@\t\r]/.test(out)) out = `'${out}`;
    return /[",\r\n]/.test(out) ? `"${out.replaceAll('"', '""')}"` : out;
  };
  return [
    report.columns.map((c) => cell(c.label)).join(','),
    ...rows.map((row) => report.columns.map((c) => cell(row[c.key]!, c.numeric)).join(',')),
  ]
    .join('\r\n')
    .concat('\r\n');
}
