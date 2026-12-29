import { LOOKUPS } from '@/features/master-data/services/api';

export const ORDER_STATUSES = [
  'DRAFT',
  'PLANNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const;
export const SCHEDULE_STATUSES = ['PLANNED', 'CONFIRMED', 'CANCELLED'] as const;
export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;

type Named = { id: string; name: string };
type Material = { id: string; materialCode: string; name: string; unit: string };
type Warehouse = { id: string; warehouseCode: string; name: string };

export interface OrderRow {
  id: string;
  orderNumber: string;
  status: (typeof ORDER_STATUSES)[number];
  priority: (typeof PRIORITIES)[number];
  targetQuantity: string;
  producedQuantity: string;
  plannedStartDate: string;
  plannedEndDate: string;
  product: Named & { sku: string; unit: string };
  productionLine: Named & { lineCode: string };
}

export interface Order extends Omit<OrderRow, 'producedQuantity'> {
  productId: string;
  bomId: string;
  productionLineId: string;
  outputWarehouseId: string;
  actualStartAt: string | null;
  actualEndAt: string | null;
  bom: { id: string; version: number };
  outputWarehouse: Warehouse;
  createdBy: { fullName: string };
  allocations: {
    productionLineScheduleId: string;
    plannedQuantity: string;
    schedule: ScheduleSummary;
  }[];
  requirements: { material: Material; required: string; available: string }[];
  reservations: {
    id: string;
    status: string;
    reservedQuantity: string;
    consumedQuantity: string;
    releasedQuantity: string;
    item: { materialId: string; material: Material };
    warehouse: Warehouse;
  }[];
  results: {
    id: string;
    producedQuantity: string;
    productionDate: string;
    productionLineScheduleId: string;
    notes: string | null;
    batch: { id: string; batchNumber: string };
  }[];
  consumptions: {
    id: string;
    quantityConsumed: string;
    createdAt: string;
    material: Material;
  }[];
}

export interface ScheduleSummary {
  id: string;
  workDate: string;
  status: (typeof SCHEDULE_STATUSES)[number];
  plannedStartAt: string;
  plannedEndAt: string;
  shift: { name: string };
}

export interface Schedule extends ScheduleSummary {
  productionLineId: string;
  shiftId: string;
  productionLine: Named & { lineCode: string; capacityPerShift: string };
  exclusions: { id: string; startAt: string; endAt: string; reason: string }[];
  allocations: {
    plannedQuantity: string;
    productionOrder: { id: string; orderNumber: string; status: string };
  }[];
}

export interface Batch {
  id: string;
  batchNumber: string;
  quantityProduced: string;
  productionDate: string;
  product: Named & { sku: string; unit: string };
  productionOrder: { id: string; orderNumber: string; status: string };
  results: {
    id: string;
    producedQuantity: string;
    productionDate: string;
    notes: string | null;
    schedule: { workDate: string; shift: { name: string } };
    employee: { fullName: string } | null;
  }[];
}

export interface ShiftOption {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
}

export const PRODUCTION_LOOKUPS = {
  products: LOOKUPS.products,
  lines: LOOKUPS.lines,
  warehouses: {
    path: '/inventory/warehouses',
    params: { isActive: 'true' },
    label: (r: Record<string, unknown>) => `${String(r.warehouseCode)} · ${String(r.name)}`,
  },
};

const zone = 'Asia/Jakarta';

export const day = (value: string) => value.slice(0, 10);

/** `07:00`, plant time. */
export const clock = (value: string) =>
  new Intl.DateTimeFormat('en-GB', { timeStyle: 'short', timeZone: zone }).format(new Date(value));

export const scheduleLabel = (s: ScheduleSummary) =>
  `${day(s.workDate)} · ${s.shift.name} (${clock(s.plannedStartAt)}–${clock(s.plannedEndAt)})`;

/**
 * A plant wall-clock time on a date, as the API's instant. A time earlier than
 * `notBefore` belongs to the next day, which is how night shifts wrap.
 */
export function instant(date: string, time: string, notBefore?: string): string {
  const value = new Date(`${date}T${time}:00+07:00`);
  if (notBefore && value <= new Date(notBefore)) value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString();
}
