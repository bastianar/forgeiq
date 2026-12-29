import { Link } from 'react-router';
import { Badge, linkClass, RecordLink } from '@/components/data-display/record';
import { humanize, quantity } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import {
  clock,
  day,
  PRODUCTION_LOOKUPS,
  SCHEDULE_STATUSES,
  type Schedule,
} from '@/features/production/production';
import { useCan } from '@/stores/auth-store';

export function Component() {
  const canPlan = useCan('production.plan');
  return (
    <ListView<Schedule>
      domain="production"
      title="Line schedules"
      description="When each line runs. Only confirmed schedules can carry planned orders."
      path="/production/line-schedules"
      empty="No schedules yet."
      action={
        canPlan && (
          <Link to="/production/schedules/new" className={linkClass}>
            New schedule
          </Link>
        )
      }
      filters={[
        { name: 'productionLineId', label: 'Line', lookup: PRODUCTION_LOOKUPS.lines },
        {
          name: 'status',
          label: 'Status',
          options: SCHEDULE_STATUSES.map((value) => ({ value, label: humanize(value) })),
        },
        { name: 'from', label: 'From', type: 'date' },
        { name: 'to', label: 'To', type: 'date' },
      ]}
      columns={[
        {
          header: 'Work date',
          cell: (row) => (
            <RecordLink to={`/production/schedules/${row.id}`}>{day(row.workDate)}</RecordLink>
          ),
        },
        { header: 'Line', cell: (row) => row.productionLine.lineCode },
        { header: 'Shift', cell: (row) => row.shift.name },
        {
          header: 'Time',
          cell: (row) => `${clock(row.plannedStartAt)}–${clock(row.plannedEndAt)}`,
        },
        { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        {
          header: 'Allocated / capacity',
          cell: (row) => {
            // Drafts hold no capacity until they are planned.
            const used = row.allocations
              .filter((a) => a.productionOrder.status !== 'DRAFT')
              .reduce((sum, a) => sum + Number(a.plannedQuantity), 0);
            return `${quantity(String(used))} / ${quantity(row.productionLine.capacityPerShift)}`;
          },
        },
      ]}
    />
  );
}
