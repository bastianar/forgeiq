import type { Lookup } from '@/features/master-data/services/api';

export interface Material {
  id: string;
  materialCode: string;
  name: string;
  unit: string;
}

type Person = { id: string; fullName: string } | null;

export const REQUISITION_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
] as const;

export const ORDER_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'SENT',
  'PARTIALLY_RECEIVED',
  'COMPLETED',
  'CLOSED_SHORT',
  'CANCELLED',
] as const;

export const RECEIPT_STATUSES = ['DRAFT', 'CONFIRMED', 'CANCELLED'] as const;

export interface Requisition {
  id: string;
  requisitionNumber: string;
  status: (typeof REQUISITION_STATUSES)[number];
  notes: string | null;
  createdAt: string;
  requestedById: string;
  requestedBy: Person;
  approvedBy: Person;
  department: { name: string };
  items: {
    id: string;
    materialId: string;
    requestedQuantity: string;
    notes: string | null;
    material: Material;
  }[];
  purchaseOrder: { id: string; poNumber: string; status: string } | null;
}

export interface Order {
  id: string;
  poNumber: string;
  status: (typeof ORDER_STATUSES)[number];
  orderDate: string;
  expectedDeliveryDate: string | null;
  totalAmount: string;
  createdById: string;
  supplierId: string;
  requisitionId: string;
  supplier: { id: string; name: string; supplierCode: string };
  requisition: { id: string; requisitionNumber: string };
  createdBy: Person;
  approvedBy: Person;
  closeReason: string | null;
  cancelReason: string | null;
  items: {
    id: string;
    materialId: string;
    orderedQuantity: string;
    unitPrice: string;
    receivedQuantity: string;
    acceptedQuantity: string;
    rejectedQuantity: string;
    material: Material;
  }[];
  receipts: { id: string; receiptNumber: string; status: string }[];
}

export interface Receipt {
  id: string;
  receiptNumber: string;
  status: (typeof RECEIPT_STATUSES)[number];
  createdAt: string;
  receivedAt: string | null;
  purchaseOrder: { id: string; poNumber: string; supplier: { name: string } };
  warehouse: { warehouseCode: string; name: string };
  receivedBy: Person;
  items: {
    id: string;
    receivedQuantity: string;
    acceptedQuantity: string;
    rejectedQuantity: string;
    purchaseOrderItem: { orderedQuantity: string; material: Material };
  }[];
}

export const materialLabel = (material: Material) =>
  `${material.materialCode} · ${material.name} (${material.unit})`;

export const PROCUREMENT_LOOKUPS = {
  materials: {
    path: '/procurement/material-options',
    label: (r) => `${String(r.materialCode)} · ${String(r.name)} (${String(r.unit)})`,
  },
  suppliers: {
    path: '/procurement/suppliers',
    params: { isActive: 'true' },
    label: (r) => `${String(r.supplierCode)} · ${String(r.name)}`,
  },
  warehouses: {
    path: '/inventory/warehouses',
    params: { isActive: 'true' },
    label: (r) => `${String(r.warehouseCode)} · ${String(r.name)}`,
  },
} satisfies Record<string, Lookup>;
