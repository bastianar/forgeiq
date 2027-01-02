import type { Database } from '../../shared/db/prisma.js';
import { Decimal } from '../inventory/ledger.js';
import { toDate } from '../master-data/fields.js';
import { length, type Interval } from './intervals.js';
import { businessToday, instants, type Period } from './period.js';

const zero = new Decimal(0);
const money = (value: Decimal) => value.toDecimalPlaces(2).toFixed(2);

const counts = <T extends string>(rows: { status: T; _count: number }[]) =>
  Object.fromEntries(rows.map((row) => [row.status, row._count]));

/** Stock as it is now; the period does not apply to it. */
export async function inventorySummary(
  db: Database,
  warehouseId?: string,
  list: { search?: string | undefined; limit?: number | undefined } = {},
) {
  // Minimum stock is company-wide, so low stock ignores the warehouse filter.
  const balances = await db.inventoryBalance.findMany({
    include: { item: { include: { material: true, product: true } } },
  });
  let total = zero;
  let available = zero;
  let unreserved = zero;
  const byStatus = new Map<string, Decimal>();
  const free = new Map<string, Decimal>();
  for (const balance of balances) {
    const { materialId } = balance.item;
    if (materialId && balance.status === 'AVAILABLE') {
      const issuable = balance.quantityOnHand.minus(balance.quantityReserved);
      free.set(materialId, (free.get(materialId) ?? zero).plus(issuable));
    }
    if (warehouseId && balance.warehouseId !== warehouseId) continue;
    const cost = balance.item.material?.unitCost ?? balance.item.product!.standardCost;
    const value = balance.quantityOnHand.times(cost);
    total = total.plus(value);
    byStatus.set(balance.status, (byStatus.get(balance.status) ?? zero).plus(value));
    if (balance.status !== 'AVAILABLE') continue;
    available = available.plus(value);
    const issuable = balance.quantityOnHand.minus(balance.quantityReserved);
    unreserved = unreserved.plus(issuable.times(cost));
  }
  const materials = await db.material.findMany({
    where: { isActive: true },
    orderBy: { materialCode: 'asc' },
  });
  // Worst first, by the share of the minimum on hand, as units differ.
  const share = (m: (typeof materials)[number]) =>
    (free.get(m.id) ?? zero).dividedBy(m.minimumStock).toNumber();
  const lowStock = materials
    .filter((m) => (free.get(m.id) ?? zero).lessThan(m.minimumStock))
    .sort((a, b) => share(a) - share(b))
    .map((m) => ({
      id: m.id,
      materialCode: m.materialCode,
      name: m.name,
      unit: m.unit,
      available: (free.get(m.id) ?? zero).toString(),
      minimumStock: m.minimumStock.toString(),
    }));
  const needle = list.search?.toLowerCase();
  const listed = needle
    ? lowStock.filter((m) => `${m.materialCode} ${m.name}`.toLowerCase().includes(needle))
    : lowStock;
  return {
    currency: 'IDR',
    inventoryValue: money(total),
    availableValue: money(available),
    unreservedValue: money(unreserved),
    valueByStatus: [...byStatus].map(([status, value]) => ({ status, value: money(value) })),
    lowStockCount: lowStock.length,
    lowStock: listed.slice(0, list.limit ?? 10),
    lowStockMatches: listed.length,
    turnover: turnover(),
  };
}

export const turnover = () => ({
  value: null,
  status: 'NOT_AVAILABLE' as const,
  reason: 'The costing method and the data it needs are not yet defined',
});

/** Work orders scheduled in the period and downtime that overlapped it. */
export async function maintenanceSummary(db: Database, period: Period, productionLineId?: string) {
  const machine = productionLineId ? { productionLineId } : {};
  const { start, end } = instants(period);
  const asOf = new Date();
  const [machines, orders, downtime, open] = await Promise.all([
    db.machine.groupBy({ by: ['status'], where: { ...machine, isActive: true }, _count: true }),
    db.maintenanceWorkOrder.groupBy({
      by: ['status'],
      where: { machine, scheduledDate: { gte: period.from, lte: period.to } },
      _count: true,
    }),
    db.machineDowntime.findMany({
      where: {
        machine,
        startTime: { lt: end },
        OR: [{ endTime: null }, { endTime: { gt: start } }],
      },
      include: { machine: { select: { machineCode: true, name: true } } },
    }),
    db.machineDowntime.count({ where: { machine, endTime: null } }),
  ]);
  // Only the part inside the period counts.
  const clip = (row: (typeof downtime)[number]): Interval => [
    Math.max(row.startTime.getTime(), start.getTime()),
    Math.min((row.endTime ?? asOf).getTime(), end.getTime()),
  ];
  const minutes = (rows: typeof downtime) =>
    Math.round(rows.reduce((sum, row) => sum + length([clip(row)]), 0) / 60_000);
  const byMachine = [...new Set(downtime.map((d) => d.machine.machineCode))]
    .map((machineCode) => ({
      machineCode,
      minutes: minutes(downtime.filter((d) => d.machine.machineCode === machineCode)),
    }))
    .sort((a, b) => b.minutes - a.minutes || a.machineCode.localeCompare(b.machineCode));
  return {
    machinesByStatus: counts(machines),
    workOrdersByStatus: counts(orders),
    openDowntime: open,
    plannedDowntimeMinutes: minutes(downtime.filter((d) => d.downtimeType === 'PLANNED')),
    unplannedDowntimeMinutes: minutes(downtime.filter((d) => d.downtimeType === 'UNPLANNED')),
    topDowntime: byMachine.slice(0, 5),
  };
}

export async function procurementSummary(db: Database, period: Period) {
  const ordered = { orderDate: { gte: period.from, lte: period.to } };
  const [requisitions, orders, value, awaiting] = await Promise.all([
    db.purchaseRequisition.groupBy({ by: ['status'], _count: true }),
    db.purchaseOrder.groupBy({ by: ['status'], where: ordered, _count: true }),
    db.purchaseOrder.aggregate({
      where: {
        ...ordered,
        status: { in: ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'COMPLETED', 'CLOSED_SHORT'] },
      },
      _sum: { totalAmount: true },
    }),
    db.purchaseOrder.count({ where: { status: { in: ['SENT', 'PARTIALLY_RECEIVED'] } } }),
  ]);
  return {
    currency: 'IDR',
    requisitionsByStatus: counts(requisitions),
    ordersByStatus: counts(orders),
    committedValue: money(value._sum.totalAmount ?? zero),
    awaitingReceipt: awaiting,
  };
}

export async function employeeSummary(db: Database) {
  const today = businessToday();
  const [departments, active, onShift] = await Promise.all([
    db.department.findMany({
      include: { _count: { select: { employees: { where: { employmentStatus: 'ACTIVE' } } } } },
      orderBy: { name: 'asc' },
    }),
    db.employee.count({ where: { employmentStatus: 'ACTIVE' } }),
    db.employeeShiftAssignment.count({ where: { workDate: today } }),
  ]);
  return {
    activeEmployees: active,
    assignedToday: onShift,
    today: toDate(today),
    byDepartment: departments.map((d) => ({ name: d.name, employees: d._count.employees })),
  };
}
