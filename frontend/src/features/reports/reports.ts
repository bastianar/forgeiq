export interface Kpi {
  value: string | null;
  status: 'AVAILABLE' | 'PROVISIONAL' | 'NOT_AVAILABLE';
  reason?: string;
}

export interface Oee {
  availability: Kpi;
  performance: Kpi;
  quality: Kpi;
  oee: Kpi;
  plannedMinutes: number;
  downtimeMinutes: number;
  operatingMinutes: number;
  output: string;
}

export interface OeeReport {
  total: Oee;
  lines: (Oee & { line: { id: string; lineCode: string; name: string } })[];
}

export interface Sections {
  oee?: OeeReport;
  production?: {
    planned: string;
    actual: string;
    achievement: Kpi;
    trend: { date: string; planned: string; actual: string }[];
    ordersByStatus: Record<string, number>;
  };
  quality?: {
    passed: string;
    failed: string;
    passRate: Kpi;
    defectRate: Kpi;
    byCategory: { id: string; name: string; quantity: string }[];
  };
  inventory?: {
    inventoryValue: string;
    availableValue: string;
    unreservedValue: string;
    valueByStatus: { status: string; value: string }[];
    lowStockCount: number;
    lowStock: {
      id: string;
      materialCode: string;
      name: string;
      unit: string;
      available: string;
      minimumStock: string;
    }[];
    turnover: { reason: string };
  };
  maintenance?: {
    machinesByStatus: Record<string, number>;
    workOrdersByStatus: Record<string, number>;
    openDowntime: number;
    plannedDowntimeMinutes: number;
    unplannedDowntimeMinutes: number;
    topDowntime: { machineCode: string; minutes: number }[];
  };
  procurement?: {
    committedValue: string;
    awaitingReceipt: number;
    ordersByStatus: Record<string, number>;
    requisitionsByStatus: Record<string, number>;
  };
  employees?: {
    activeEmployees: number;
    assignedToday: number;
    byDepartment: { name: string; employees: number }[];
  };
}

export interface Dashboard {
  period: { from: string; to: string; timezone: string };
  sections: Sections;
}

export interface Activity {
  id: string;
  module: string;
  action: string;
  entityType: string;
  createdAt: string;
}

export const rupiah = (value: string) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number(value));

export const rate = (kpi: Kpi) =>
  kpi.value === null ? 'N/A' : `${Number(kpi.value).toLocaleString('id-ID')}%`;

export const REPORT_TYPES = [
  { value: 'production', label: 'Production', permission: 'production.read' },
  { value: 'inventory', label: 'Inventory', permission: 'inventory.read' },
  { value: 'quality', label: 'Quality', permission: 'quality.read' },
  { value: 'maintenance', label: 'Maintenance', permission: 'maintenance.read' },
  { value: 'procurement', label: 'Procurement', permission: 'procurement.read' },
];
