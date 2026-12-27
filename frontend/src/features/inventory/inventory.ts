import type { Lookup } from '@/features/master-data/services/api';

export interface Item {
  id: string;
  itemType: string;
  code: string;
  name: string;
  unit: string;
}

export interface Warehouse {
  id: string;
  warehouseCode: string;
  name: string;
}

export interface ItemStock extends Item {
  minimumStock: string | null;
  quantityOnHand: string;
  availableOnHand: string;
  quantityReserved: string;
  quantityAvailable: string;
  lowStock: boolean;
}

export interface Balance {
  id: string;
  status: Status;
  item: Item;
  warehouse: Warehouse;
  quantityOnHand: string;
  quantityReserved: string;
  quantityAvailable: string;
}

export interface Transaction {
  id: string;
  transactionType: string;
  quantity: string;
  fromStatus: Status | null;
  toStatus: Status | null;
  referenceType: string;
  notes: string | null;
  createdAt: string;
  item: Item;
  warehouse: Warehouse;
  createdBy: { fullName: string };
}

export interface Reservation {
  id: string;
  productionOrderId: string;
  status: string;
  item: Item;
  warehouse: Warehouse;
  reservedQuantity: string;
  consumedQuantity: string;
  releasedQuantity: string;
  outstandingQuantity: string;
}

export interface Summary {
  inventoryValue: string;
  availableValue: string;
  issuableValue: string;
  lowStockCount: number;
  byWarehouse: {
    warehouseId: string;
    warehouseCode: string;
    warehouseName: string;
    status: Status;
    value: string;
  }[];
}

export const STATUSES = [
  'AVAILABLE',
  'WORK_IN_PROGRESS',
  'QC_HOLD',
  'QUARANTINED',
  'REWORK',
] as const;
export type Status = (typeof STATUSES)[number];

export const TRANSACTION_TYPES = [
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
];

/** `QC_HOLD` → `QC hold`. */
export const humanize = (value: string) =>
  (value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ')).replace(/^Qc/, 'QC');

/** Quantities arrive as exact decimal strings with up to four decimals. */
export const quantity = (value: string) =>
  new Intl.NumberFormat('id-ID', { maximumFractionDigits: 4 }).format(Number(value));

/**
 * Reads a typed quantity the way quantities are displayed (id-ID): a comma for
 * decimals, dots only between groups of thousands. Returns the API's form, or
 * null. `1.5` is rejected because it could be read either way.
 */
export function parseQuantity(input: string): string | null {
  const text = input.trim();
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,4})?$/.test(text)) return null;
  const canonical = text.replaceAll('.', '').replace(',', '.');
  return canonical.split('.')[0]!.length <= 14 ? canonical : null;
}

export const money = (value: string) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR' }).format(Number(value));

export const dateTime = (value: string) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(value));

export const itemLabel = (item: Item) => `${item.code} · ${item.name}`;

const inactive = (record: Record<string, unknown>) =>
  record.isActive === false ? ' — inactive' : '';

export const STOCK_LOOKUPS = {
  items: {
    path: '/inventory/items',
    label: (r) => `${String(r.code)} · ${String(r.name)} (${String(r.unit)})${inactive(r)}`,
  },
  warehouses: {
    path: '/inventory/warehouses',
    label: (r) => `${String(r.warehouseCode)} · ${String(r.name)}${inactive(r)}`,
  },
} satisfies Record<string, Lookup>;
