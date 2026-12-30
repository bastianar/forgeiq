import { Link } from 'react-router';
import { Badge, linkClass, RecordLink } from '@/components/data-display/record';
import { humanize } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import {
  MACHINE_LOOKUP,
  MAINTENANCE_TYPES,
  WORK_ORDER_STATUSES,
  type WorkOrder,
} from '@/features/maintenance/maintenance';
import { day } from '@/features/production/production';
import { useCan } from '@/stores/auth-store';

const options = (values: readonly string[]) =>
  values.map((value) => ({ value, label: humanize(value) }));

export function Component() {
  const canCreate = useCan('maintenance.create');
  return (
    <ListView<WorkOrder>
      domain="maintenance"
      title="Work orders"
      description="A new request is an open work order until it is approved or cancelled."
      path="/maintenance/work-orders"
      empty="No work orders yet."
      action={
        canCreate && (
          <Link to="/maintenance/work-orders/new" className={linkClass}>
            New work order
          </Link>
        )
      }
      filters={[
        { name: 'search', label: 'Search' },
        { name: 'status', label: 'Status', options: options(WORK_ORDER_STATUSES) },
        { name: 'maintenanceType', label: 'Type', options: options(MAINTENANCE_TYPES) },
        { name: 'machineId', label: 'Machine', lookup: MACHINE_LOOKUP },
      ]}
      columns={[
        {
          header: 'Work order',
          cell: (row) => (
            <RecordLink to={`/maintenance/work-orders/${row.id}`}>{row.workOrderNumber}</RecordLink>
          ),
        },
        { header: 'Title', cell: (row) => row.title },
        { header: 'Machine', cell: (row) => row.machine.machineCode },
        { header: 'Type', cell: (row) => humanize(row.maintenanceType) },
        { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        { header: 'Scheduled', cell: (row) => (row.scheduledDate ? day(row.scheduledDate) : '—') },
        { header: 'Technician', cell: (row) => row.assignedTo?.fullName ?? '—' },
      ]}
    />
  );
}
