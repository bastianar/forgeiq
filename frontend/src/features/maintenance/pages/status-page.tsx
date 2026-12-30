import { Badge, RecordLink } from '@/components/data-display/record';
import { humanize } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { MACHINE_STATUSES, type Machine } from '@/features/maintenance/maintenance';
import { LOOKUPS } from '@/features/master-data/services/api';

export function Component() {
  return (
    <ListView<Machine>
      domain="maintenance"
      title="Machine status"
      description="Open a machine to see its history or verify that it is ready."
      path="/maintenance/machines"
      empty="No machines yet."
      filters={[
        { name: 'search', label: 'Search' },
        {
          name: 'status',
          label: 'Status',
          options: MACHINE_STATUSES.map((value) => ({ value, label: humanize(value) })),
        },
        { name: 'productionLineId', label: 'Line', lookup: LOOKUPS.lines },
      ]}
      columns={[
        {
          header: 'Machine',
          cell: (row) => (
            <RecordLink to={`/maintenance/status/${row.id}`}>{row.machineCode}</RecordLink>
          ),
        },
        { header: 'Name', cell: (row) => row.name },
        { header: 'Line', cell: (row) => row.productionLine.lineCode },
        { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        { header: 'Active', cell: (row) => (row.isActive ? 'Yes' : 'No') },
      ]}
    />
  );
}
