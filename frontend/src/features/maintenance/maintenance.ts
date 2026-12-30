import type { Lookup } from '@/features/master-data/services/api';

export const WORK_ORDER_STATUSES = [
  'OPEN',
  'APPROVED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const;
export const MAINTENANCE_TYPES = ['PREVENTIVE', 'CORRECTIVE', 'EMERGENCY'] as const;
export const MACHINE_STATUSES = ['OPERATIONAL', 'IDLE', 'MAINTENANCE', 'BREAKDOWN'] as const;
export const DOWNTIME_TYPES = ['PLANNED', 'UNPLANNED'] as const;

export type MachineSummary = {
  id: string;
  machineCode: string;
  name: string;
  status: (typeof MACHINE_STATUSES)[number];
};

export interface Machine extends MachineSummary {
  manufacturer: string | null;
  installationDate: string | null;
  isActive: boolean;
  productionLine: { lineCode: string; name: string };
}

export interface WorkOrder {
  id: string;
  workOrderNumber: string;
  title: string;
  description: string;
  maintenanceType: (typeof MAINTENANCE_TYPES)[number];
  status: (typeof WORK_ORDER_STATUSES)[number];
  scheduledDate: string | null;
  approvedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  machine: MachineSummary;
  assignedTo: { id: string; fullName: string } | null;
  approvedBy: { fullName: string } | null;
}

export interface Downtime {
  id: string;
  startTime: string;
  endTime: string | null;
  durationMinutes: string | null;
  downtimeType: (typeof DOWNTIME_TYPES)[number];
  isLineStopping: boolean;
  reason: string;
  machine?: MachineSummary;
  workOrder?: { id: string; workOrderNumber: string } | null;
}

export interface Verification {
  id: string;
  result: 'PASSED' | 'FAILED';
  resultingStatus: string | null;
  notes: string | null;
  verifiedAt: string;
  verifiedBy: { fullName: string };
}

/** Date and time in plant time. */
export const moment = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Jakarta',
      }).format(new Date(value))
    : '—';

export const minutes = (value: string | null) =>
  value === null ? 'Open' : `${Math.round(Number(value))} min`;

export const MACHINE_LOOKUP: Lookup = {
  path: '/maintenance/machines',
  params: { isActive: 'true' },
  label: (r) => `${String(r.machineCode)} · ${String(r.name)}`,
};

export const TECHNICIANS: Lookup = {
  path: '/maintenance/technician-options',
  label: (r) => `${String(r.employeeNumber)} · ${String(r.fullName)}`,
};
