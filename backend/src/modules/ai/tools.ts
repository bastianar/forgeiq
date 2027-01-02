/**
 * The registered read tools (AI_INTEGRATION.md section 5). Each one only reads,
 * through the same calculations the screens use, and returns a bounded result.
 * Employee data and supplier contact details are never selected.
 */
import { z } from 'zod';
import type { PermissionKey } from '../../shared/constants/permissions.js';
import type { Database } from '../../shared/db/prisma.js';
import { date } from '../master-data/fields.js';
import { toDate } from '../master-data/fields.js';
import { analyse } from '../quality/disposition.service.js';
import * as summaries from '../reports/domain-summaries.js';
import { describePeriod, instants, resolvePeriod } from '../reports/period.js';
import { achievement, calculateOee, loadShifts, trend } from '../reports/production-kpi.js';
import { REPORTS, sortRows, type ReportType } from '../reports/report.service.js';

export type Domain =
  'production' | 'inventory' | 'quality' | 'maintenance' | 'procurement' | 'analytics';

const DEFAULT_ROWS = 10;
/** Series keep their newest points, so a long period never loses the present. */
const MAX_POINTS = 60;
const MAX_ROWS = 25;

const limit = z.number().int().min(1).max(MAX_ROWS).optional();
const search = z.string().trim().max(100).optional();
const dated = { from: date.optional(), to: date.optional() };

const periodSchema = z.strictObject(dated);
const listSchema = z.strictObject({ ...dated, search, limit });
const currentSchema = z.strictObject({ search, limit });
const noArguments = z.strictObject({});

interface Arguments {
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
  limit?: number | undefined;
}

export interface ToolContext {
  db: Database;
  /** Whether another registered tool is also open to this user. */
  may: (tool: string) => boolean;
}

export interface ToolResult {
  data: unknown;
  /** The reporting period, or null for figures as they are now. */
  period: ReturnType<typeof describePeriod> | null;
  definition?: string;
}

export interface Tool {
  name: string;
  domain: Domain;
  description: string;
  permissions: PermissionKey[];
  schema: z.ZodType<Arguments, unknown>;
  run: (args: Arguments, context: ToolContext) => Promise<ToolResult>;
}

const rows = <T>(all: T[], args: Arguments) => ({
  total: all.length,
  rows: all.slice(0, args.limit ?? DEFAULT_ROWS),
});
const contains = (text: string) => ({ contains: text, mode: 'insensitive' as const });
const text = (value: { toString(): string }) => value.toString();

const latest = <T>(points: T[]) => ({
  omittedEarlier: Math.max(0, points.length - MAX_POINTS),
  rows: points.slice(-MAX_POINTS),
});

/** Jakarta wall-clock time, so the model never has to convert from UTC. */
const wib = (instant: Date) =>
  `${new Date(instant.getTime() + 7 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ')} WIB`;

const periodOf = (args: Arguments) => {
  const period = resolvePeriod(args);
  return { period, described: describePeriod(period), ...instants(period) };
};

/** A tool over figures of a period. */
function periodic(
  definition: string | undefined,
  load: (
    context: ToolContext,
    window: ReturnType<typeof periodOf>,
    args: Arguments,
  ) => Promise<unknown>,
): Tool['run'] {
  return async (args, context) => {
    const window = periodOf(args);
    return {
      data: await load(context, window, args),
      period: window.described,
      ...(definition && { definition }),
    };
  };
}

/** A tool over the present state, where a date range would mislead. */
function current(
  load: (context: ToolContext, args: Arguments) => Promise<unknown>,
  definition?: string,
): Tool['run'] {
  return async (args, context) => ({
    data: await load(context, args),
    period: null,
    ...(definition && { definition }),
  });
}

const report = (type: ReportType, sortBy: string): Tool['run'] => {
  const source = REPORTS[type];
  const load = async ({ db }: ToolContext, args: Arguments) => {
    const period = resolvePeriod(args);
    const found = await source.load(db, { period, search: args.search });
    return rows(sortRows(source, found, sortBy, 'desc'), args);
  };
  return source.dated
    ? periodic(undefined, (context, _window, args) => load(context, args))
    : current(load);
};

const ACHIEVEMENT =
  'Produced quantity divided by the quantity planned on the same confirmed shifts that have ended';
const PASS_RATE =
  'Final AVAILABLE quantity divided by final AVAILABLE plus QUARANTINED quantity of the batches produced in the period; a reinspected unit counts once';
const OEE =
  'Availability times performance times quality, over confirmed shifts that have ended. Provisional while output awaits a final QC decision';
const USABLE =
  'Usable stock is AVAILABLE quantity less reservations. Other statuses cannot be issued';

const productionSummary = periodic(ACHIEVEMENT, async ({ db }, { period }) => {
  const orders = await db.productionOrder.groupBy({
    by: ['status'],
    where: { plannedStartDate: { gte: period.from, lte: period.to } },
    _count: true,
  });
  return {
    ...achievement(await loadShifts(db, { period })),
    ordersByStatus: Object.fromEntries(orders.map((row) => [row.status, row._count])),
  };
});

const qualityFigures = periodic(PASS_RATE, ({ db }, { period }) => analyse(db, period));

const inventorySummary = current(async ({ db }) => {
  return { ...(await summaries.inventorySummary(db)), lowStock: undefined };
}, USABLE);

const maintenanceSummary = periodic(
  'Downtime minutes count only the part inside the period. asOfNow figures are the present state, not of the period',
  async ({ db }, { period }) => {
    const { machinesByStatus, openDowntime, ...ofPeriod } = await summaries.maintenanceSummary(
      db,
      period,
    );
    return { ofPeriod, asOfNow: { machinesByStatus, openDowntime } };
  },
);

const procurementSummary = periodic(
  'asOfNow figures count every record as it stands today, whatever its date',
  async ({ db }, { period }) => {
    const { requisitionsByStatus, awaitingReceipt, ...ofPeriod } =
      await summaries.procurementSummary(db, period);
    return { ofPeriod, asOfNow: { requisitionsByStatus, awaitingReceipt } };
  },
);

const defects = (db: Database, { period }: ReturnType<typeof periodOf>) =>
  db.defectRecord.findMany({
    where: {
      inspection: {
        status: { not: 'PENDING' },
        batch: { productionDate: { gte: period.from, lte: period.to } },
      },
    },
    include: {
      category: { select: { name: true } },
      inspection: { select: { batch: { select: { productionDate: true } } } },
    },
  });

const tool = (
  name: string,
  domain: Domain,
  permissions: PermissionKey[],
  schema: z.ZodType<Arguments, unknown>,
  description: string,
  run: Tool['run'],
): Tool => ({ name, domain, permissions, schema, description, run });

const production = (name: string, schema: Tool['schema'], about: string, run: Tool['run']) =>
  tool(name, 'production', ['production.read'], schema, about, run);
const inventory = (name: string, schema: Tool['schema'], about: string, run: Tool['run']) =>
  tool(name, 'inventory', ['inventory.read'], schema, about, run);
const quality = (name: string, schema: Tool['schema'], about: string, run: Tool['run']) =>
  tool(name, 'quality', ['quality.read'], schema, about, run);
const maintenance = (name: string, schema: Tool['schema'], about: string, run: Tool['run']) =>
  tool(name, 'maintenance', ['maintenance.read'], schema, about, run);
const procurement = (name: string, schema: Tool['schema'], about: string, run: Tool['run']) =>
  tool(name, 'procurement', ['procurement.read'], schema, about, run);

export const TOOLS: Tool[] = [
  production(
    'get_production_summary',
    periodSchema,
    'Planned and produced quantity, achievement and production orders by status.',
    productionSummary,
  ),
  production(
    'get_production_orders',
    listSchema,
    'Production orders with target and produced quantity. search matches order number or product.',
    report('production', 'plannedStart'),
  ),
  production(
    'get_production_trends',
    periodSchema,
    'Planned and produced quantity per work date.',
    periodic(ACHIEVEMENT, async ({ db }, { period }) =>
      latest(trend(await loadShifts(db, { period }))),
    ),
  ),
  production(
    'get_production_achievement',
    periodSchema,
    'Production achievement of the period.',
    periodic(ACHIEVEMENT, async ({ db }, { period }) =>
      achievement(await loadShifts(db, { period })),
    ),
  ),
  production(
    'get_production_line_performance',
    periodSchema,
    'Planned, produced and achievement of each production line.',
    periodic(ACHIEVEMENT, async ({ db }, { period }) => {
      const shifts = await loadShifts(db, { period });
      return [...new Set(shifts.map((s) => s.productionLineId))].map((id) => {
        const own = shifts.filter((s) => s.productionLineId === id);
        return { line: own[0]!.productionLine.lineCode, ...achievement(own) };
      });
    }),
  ),

  inventory(
    'get_inventory_summary',
    noArguments,
    'Current stock value, total and by status.',
    inventorySummary,
  ),
  inventory(
    'get_low_stock_materials',
    currentSchema,
    'Materials whose usable stock is below the minimum, worst first.',
    current(async ({ db }, args) => {
      const { lowStockMatches, lowStock } = await summaries.inventorySummary(db, undefined, args);
      return { total: lowStockMatches, rows: lowStock };
    }, USABLE),
  ),
  inventory(
    'get_inventory_transactions',
    listSchema,
    'Latest stock movements of the period. search matches a material code, SKU or item name.',
    periodic(undefined, async ({ db }, { start, end }, args) => {
      const item = args.search && {
        item: {
          OR: [
            { material: { materialCode: contains(args.search) } },
            { material: { name: contains(args.search) } },
            { product: { sku: contains(args.search) } },
            { product: { name: contains(args.search) } },
          ],
        },
      };
      const where = { createdAt: { gte: start, lt: end }, ...item };
      const [total, found] = await Promise.all([
        db.inventoryTransaction.count({ where }),
        db.inventoryTransaction.findMany({
          where,
          take: args.limit ?? DEFAULT_ROWS,
          orderBy: { createdAt: 'desc' },
          include: { warehouse: true, item: { include: { material: true, product: true } } },
        }),
      ]);
      return {
        total,
        rows: found.map((row) => ({
          at: wib(row.createdAt),
          type: row.transactionType,
          code: row.item.material?.materialCode ?? row.item.product!.sku,
          quantity: text(row.quantity),
          from: row.fromStatus,
          to: row.toStatus,
          warehouse: row.warehouse.warehouseCode,
        })),
      };
    }),
  ),
  inventory(
    'get_material_details',
    currentSchema,
    'Materials with unit, minimum stock and stock per warehouse and status. search matches code or name.',
    current(async ({ db }, args) => {
      const where = args.search
        ? {
            OR: [{ materialCode: contains(args.search) }, { name: contains(args.search) }],
          }
        : {};
      const [total, found] = await Promise.all([
        db.material.count({ where }),
        db.material.findMany({
          where,
          take: args.limit ?? 5,
          orderBy: { materialCode: 'asc' },
          include: {
            inventoryItem: { include: { balances: { include: { warehouse: true } } } },
          },
        }),
      ]);
      return {
        total,
        rows: found.map((material) => ({
          code: material.materialCode,
          name: material.name,
          unit: material.unit,
          minimumStock: text(material.minimumStock),
          isActive: material.isActive,
          stock: (material.inventoryItem?.balances ?? []).map((balance) => ({
            warehouse: balance.warehouse.warehouseCode,
            status: balance.status,
            onHand: text(balance.quantityOnHand),
            reserved: text(balance.quantityReserved),
          })),
        })),
      };
    }, USABLE),
  ),
  inventory(
    'get_inventory_turnover',
    noArguments,
    'Inventory turnover.',
    current(() => Promise.resolve(summaries.turnover())),
  ),

  quality(
    'get_quality_summary',
    periodSchema,
    'Passed and failed quantity, pass and defect rate, and defects by category.',
    qualityFigures,
  ),
  quality(
    'get_defect_analysis',
    periodSchema,
    'Defect quantities by category and severity.',
    periodic(undefined, async ({ db }, { period }) => (await analyse(db, period)).byCategory),
  ),
  quality(
    'get_defect_trends',
    periodSchema,
    'Defect quantity per production date and category.',
    periodic(undefined, async ({ db }, window) => {
      const totals = new Map<string, number>();
      for (const record of await defects(db, window)) {
        const key = `${toDate(record.inspection.batch.productionDate)}|${record.category.name}`;
        totals.set(key, (totals.get(key) ?? 0) + Number(record.quantity));
      }
      const points = [...totals]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, quantity]) => {
          const [productionDate, category] = key.split('|');
          return { productionDate, category, quantity };
        });
      return latest(points);
    }),
  ),
  quality(
    'get_quality_pass_rate',
    periodSchema,
    'Quality pass and defect rate.',
    periodic(PASS_RATE, async ({ db }, { period }) => {
      return { ...(await analyse(db, period)), byCategory: undefined };
    }),
  ),
  quality(
    'get_quality_inspections',
    listSchema,
    'Latest inspections of the period. search matches inspection or batch number.',
    periodic(undefined, async ({ db }, { start, end }, args) => {
      const where = {
        inspectionDate: { gte: start, lt: end },
        ...(args.search && {
          OR: [
            { inspectionNumber: contains(args.search) },
            { batch: { batchNumber: contains(args.search) } },
          ],
        }),
      };
      const [total, found] = await Promise.all([
        db.qualityInspection.count({ where }),
        db.qualityInspection.findMany({
          where,
          take: args.limit ?? DEFAULT_ROWS,
          orderBy: { inspectionDate: 'desc' },
          include: { batch: { include: { product: { select: { name: true } } } } },
        }),
      ]);
      return {
        total,
        rows: found.map((row) => ({
          inspection: row.inspectionNumber,
          batch: row.batch.batchNumber,
          product: row.batch.product.name,
          status: row.status,
          inspected: text(row.inspectedQuantity),
          passed: text(row.passedQuantity),
          failed: text(row.failedQuantity),
          rework: text(row.reworkQuantity),
          date: wib(row.inspectionDate),
        })),
      };
    }),
  ),

  maintenance(
    'get_machine_status',
    currentSchema,
    'Current status of active machines. search matches machine code or name.',
    current(async ({ db }, args) => {
      const machines = await db.machine.findMany({
        where: {
          isActive: true,
          ...(args.search && {
            OR: [{ machineCode: contains(args.search) }, { name: contains(args.search) }],
          }),
        },
        orderBy: { machineCode: 'asc' },
        include: { productionLine: { select: { lineCode: true } } },
      });
      // Machines needing attention come first, so a cut list never hides them.
      const rank = ['BREAKDOWN', 'MAINTENANCE'];
      const order = (status: string) => rank.indexOf(status) + 1 || rank.length + 1;
      machines.sort((a, b) => order(a.status) - order(b.status));
      const countsByStatus: Record<string, number> = {};
      for (const m of machines) countsByStatus[m.status] = (countsByStatus[m.status] ?? 0) + 1;
      const listed = rows(
        machines.map((m) => ({
          machine: m.machineCode,
          name: m.name,
          line: m.productionLine.lineCode,
          status: m.status,
        })),
        { ...args, limit: args.limit ?? MAX_ROWS },
      );
      return { countsByStatus, ...listed };
    }),
  ),
  maintenance(
    'get_machine_downtime',
    listSchema,
    'Downtime records overlapping the period, latest first. search matches machine code.',
    periodic('A record with no end is still open', async ({ db }, { start, end }, args) => {
      const where = {
        startTime: { lt: end },
        OR: [{ endTime: null }, { endTime: { gt: start } }],
        ...(args.search && { machine: { machineCode: contains(args.search) } }),
      };
      const [total, found] = await Promise.all([
        db.machineDowntime.count({ where }),
        db.machineDowntime.findMany({
          where,
          take: args.limit ?? DEFAULT_ROWS,
          orderBy: { startTime: 'desc' },
          include: { machine: { select: { machineCode: true } } },
        }),
      ]);
      return {
        total,
        rows: found.map((row) => ({
          machine: row.machine.machineCode,
          type: row.downtimeType,
          start: wib(row.startTime),
          end: row.endTime ? wib(row.endTime) : null,
          stopsLine: row.isLineStopping,
          reason: row.reason,
        })),
      };
    }),
  ),
  maintenance(
    'get_maintenance_summary',
    periodSchema,
    'Machines and work orders by status, downtime minutes and the machines with most downtime.',
    maintenanceSummary,
  ),
  maintenance(
    'get_maintenance_history',
    listSchema,
    'Maintenance work orders of the period with downtime. search matches number, title or machine.',
    report('maintenance', 'scheduledDate'),
  ),
  maintenance(
    'get_machine_performance',
    periodSchema,
    'Machines with the most downtime minutes in the period.',
    periodic(
      'Downtime minutes count only the part inside the period',
      async ({ db }, { period }) => (await summaries.maintenanceSummary(db, period)).topDowntime,
    ),
  ),

  procurement(
    'get_procurement_summary',
    periodSchema,
    'Requisitions and purchase orders by status and committed value.',
    procurementSummary,
  ),
  procurement(
    'get_purchase_orders',
    listSchema,
    'Purchase orders of the period. search matches order number or supplier.',
    report('procurement', 'orderDate'),
  ),
  procurement(
    'get_pending_approvals',
    noArguments,
    'Requisitions and purchase orders waiting for approval now.',
    current(async ({ db }) => {
      const where = { status: 'PENDING_APPROVAL' as const };
      const [requisitionCount, requisitions, orderCount, orders] = await Promise.all([
        db.purchaseRequisition.count({ where }),
        db.purchaseRequisition.findMany({
          where,
          take: MAX_ROWS,
          orderBy: { submittedAt: 'asc' },
          include: { department: { select: { name: true } } },
        }),
        db.purchaseOrder.count({ where }),
        db.purchaseOrder.findMany({
          where,
          take: MAX_ROWS,
          orderBy: { orderDate: 'asc' },
          include: { supplier: { select: { name: true } } },
        }),
      ]);
      return {
        requisitions: {
          total: requisitionCount,
          rows: requisitions.map((r) => ({
            number: r.requisitionNumber,
            department: r.department.name,
            submittedAt: r.submittedAt ? wib(r.submittedAt) : null,
          })),
        },
        purchaseOrders: {
          total: orderCount,
          rows: orders.map((o) => ({
            number: o.poNumber,
            supplier: o.supplier.name,
            totalIdr: o.totalAmount.toFixed(2),
          })),
        },
      };
    }),
  ),
  procurement(
    'get_supplier_performance',
    periodSchema,
    'Per supplier, largest value first: orders, value, completed, closed short or overdue.',
    periodic(
      'Orders dated in the period, drafts and cancelled excluded. Overdue: still awaiting delivery after the expected date',
      async ({ db }, { period }) => {
        const orders = await db.purchaseOrder.findMany({
          where: {
            orderDate: { gte: period.from, lte: period.to },
            status: { notIn: ['DRAFT', 'CANCELLED'] },
          },
          include: { supplier: { select: { supplierCode: true, name: true } } },
        });
        const today = resolvePeriod({}).to;
        const suppliers = [...new Set(orders.map((o) => o.supplier.supplierCode))].map((code) => {
          const own = orders.filter((o) => o.supplier.supplierCode === code);
          return {
            supplier: own[0]!.supplier.name,
            orders: own.length,
            valueIdr: own.reduce((sum, o) => sum + Number(o.totalAmount), 0).toFixed(2),
            completed: own.filter((o) => o.status === 'COMPLETED').length,
            closedShort: own.filter((o) => o.status === 'CLOSED_SHORT').length,
            overdue: own.filter(
              (o) =>
                (o.status === 'SENT' || o.status === 'PARTIALLY_RECEIVED') &&
                o.expectedDeliveryDate &&
                o.expectedDeliveryDate < today,
            ).length,
          };
        });
        suppliers.sort((a, b) => Number(b.valueIdr) - Number(a.valueIdr));
        return rows(suppliers, { limit: MAX_ROWS });
      },
    ),
  ),
  procurement(
    'get_goods_receipts',
    listSchema,
    'Latest goods receipts recorded in the period. search matches receipt or order number.',
    periodic(undefined, async ({ db }, { start, end }, args) => {
      const where = {
        createdAt: { gte: start, lt: end },
        ...(args.search && {
          OR: [
            { receiptNumber: contains(args.search) },
            { purchaseOrder: { poNumber: contains(args.search) } },
          ],
        }),
      };
      const [total, found] = await Promise.all([
        db.goodsReceipt.count({ where }),
        db.goodsReceipt.findMany({
          where,
          take: args.limit ?? DEFAULT_ROWS,
          orderBy: { createdAt: 'desc' },
          include: { warehouse: true, purchaseOrder: { include: { supplier: true } } },
        }),
      ]);
      return {
        total,
        rows: found.map((row) => ({
          receipt: row.receiptNumber,
          purchaseOrder: row.purchaseOrder.poNumber,
          supplier: row.purchaseOrder.supplier.name,
          warehouse: row.warehouse.warehouseCode,
          status: row.status,
          receivedAt: row.receivedAt ? wib(row.receivedAt) : null,
        })),
      };
    }),
  ),

  tool(
    'get_oee_analysis',
    'analytics',
    ['analytics.read', 'production.read', 'maintenance.read', 'quality.read'],
    periodSchema,
    'OEE with availability, performance and quality, in total and per production line.',
    periodic(OEE, ({ db }, { period }) => calculateOee(db, { period })),
  ),
  tool(
    'get_production_report',
    'analytics',
    ['production.read'],
    listSchema,
    'The production report: orders ranked by produced quantity.',
    report('production', 'produced'),
  ),
  tool(
    'get_inventory_report',
    'analytics',
    ['inventory.read'],
    currentSchema,
    'The inventory report: current stock ranked by value.',
    report('inventory', 'value'),
  ),
  tool(
    'get_quality_report',
    'analytics',
    ['quality.read'],
    listSchema,
    'The quality report: batches ranked by quarantined quantity.',
    report('quality', 'quarantined'),
  ),
  tool(
    'get_operational_summary',
    'analytics',
    ['analytics.read'],
    periodSchema,
    'Headline figures of every domain the user may read.',
    async (args, context) => {
      const parts: [string, string, Tool['run']][] = [
        ['production', 'get_production_summary', productionSummary],
        ['inventory', 'get_inventory_summary', inventorySummary],
        ['quality', 'get_quality_summary', qualityFigures],
        ['maintenance', 'get_maintenance_summary', maintenanceSummary],
        ['procurement', 'get_procurement_summary', procurementSummary],
      ];
      const data: Record<string, unknown> = {};
      for (const [domain, name, run] of parts) {
        if (!context.may(name)) continue;
        data[domain] = (await run(domain === 'inventory' ? {} : args, context)).data;
      }
      return {
        data,
        period: describePeriod(resolvePeriod(args)),
        definition:
          'Inventory figures and every asOfNow figure are the present state; the period does not apply to them',
      };
    },
  ),
];
