export const INSPECTION_STATUSES = [
  'PENDING',
  'PASSED',
  'FAILED',
  'REWORK_REQUIRED',
  'PARTIALLY_PASSED',
] as const;
export const ACTION_STATUSES = ['OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
export const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;

type Product = { id: string; sku: string; name: string; unit: string };

export interface BatchDisposition {
  id: string;
  batchNumber: string;
  quantityProduced: string;
  productionDate: string;
  product: Product;
  productionOrder: { id: string; orderNumber: string };
  uninspected: string;
  inRework: string;
  onHold: string;
  passed: string;
  quarantined: string;
}

export interface InspectionRow {
  id: string;
  inspectionNumber: string;
  status: (typeof INSPECTION_STATUSES)[number];
  inspectionDate: string;
  inspectedQuantity: string;
  passedQuantity: string;
  failedQuantity: string;
  reworkQuantity: string;
  batch: { id: string; batchNumber: string; quantityProduced: string; product: Product };
  inspector: { fullName: string };
}

export interface Inspection extends InspectionRow {
  notes: string | null;
  submittedAt: string | null;
  updatedAt: string;
  productionOrder: { id: string; orderNumber: string };
  reinspectionOf: { id: string; inspectionNumber: string } | null;
  reinspections: {
    id: string;
    inspectionNumber: string;
    status: string;
    inspectedQuantity: string;
  }[];
  defects: {
    id: string;
    defectCategoryId: string;
    quantity: string;
    description: string | null;
    category: { name: string; severity: string };
  }[];
  correctiveActions: CorrectiveAction[];
  reworkRemaining: string;
  awaitingReinspection: string;
  inspectable: string;
}

export interface CorrectiveAction {
  id: string;
  description: string;
  status: (typeof ACTION_STATUSES)[number];
  dueDate: string | null;
  assignedTo: { id: string; fullName: string };
  inspection?: { id: string; inspectionNumber: string; batch: { batchNumber: string } };
}

export interface Defect {
  id: string;
  quantity: string;
  description: string | null;
  category: { name: string; severity: string };
  inspection: {
    id: string;
    inspectionNumber: string;
    inspectionDate: string;
    batch: { id: string; batchNumber: string; product: { name: string } };
  };
}

export interface Analysis {
  passed: string;
  failed: string;
  passRate: string | null;
  defectRate: string | null;
  byCategory: { id: string; name: string; severity: string; quantity: string }[];
}

export const DEFECT_CATEGORIES = {
  path: '/quality/defect-categories',
  params: { isActive: 'true' },
  label: (r: Record<string, unknown>) => String(r.name),
};

export const ASSIGNEES = {
  path: '/quality/assignee-options',
  label: (r: Record<string, unknown>) => `${String(r.employeeNumber)} · ${String(r.fullName)}`,
};

/** Statuses a corrective action can still move to. */
export const NEXT_STATUS: Record<CorrectiveAction['status'], CorrectiveAction['status'][]> = {
  OPEN: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};
