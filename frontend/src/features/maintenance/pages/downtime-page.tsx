import { Link } from 'react-router';
import { linkClass, RecordLink } from '@/components/data-display/record';
import { humanize } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { downtimeColumns } from '@/features/maintenance/downtime-table';
import { DOWNTIME_TYPES, MACHINE_LOOKUP, type Downtime } from '@/features/maintenance/maintenance';
import { useCan } from '@/stores/auth-store';

export function Component() {
  const canManage = useCan('maintenance.manage');
  return (
    <ListView<Downtime>
      domain="maintenance"
      title="Downtime"
      description="Downtime ends only when the machine passes a readiness verification."
      path="/maintenance/downtime"
      empty="No downtime recorded."
      action={
        canManage && (
          <Link to="/maintenance/downtime/new" className={linkClass}>
            Record downtime
          </Link>
        )
      }
      filters={[
        { name: 'machineId', label: 'Machine', lookup: MACHINE_LOOKUP },
        {
          name: 'downtimeType',
          label: 'Type',
          options: DOWNTIME_TYPES.map((value) => ({ value, label: humanize(value) })),
        },
        {
          name: 'open',
          label: 'State',
          options: [
            { value: 'true', label: 'Still open' },
            { value: 'false', label: 'Ended' },
          ],
        },
      ]}
      columns={[
        {
          header: 'Machine',
          cell: (row) => (
            <RecordLink to={`/maintenance/status/${row.machine!.id}`}>
              {row.machine!.machineCode}
            </RecordLink>
          ),
        },
        ...downtimeColumns,
      ]}
    />
  );
}
