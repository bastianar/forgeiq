import { Badge, RecordLink } from '@/components/data-display/record';
import { humanize, quantity } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { day } from '@/features/production/production';
import { INSPECTION_STATUSES, type InspectionRow } from '@/features/quality/quality';

export function Component() {
  return (
    <ListView<InspectionRow>
      domain="quality"
      title="Inspections"
      description="Start a new inspection from a batch."
      path="/quality/inspections"
      empty="No inspections yet."
      action={<RecordLink to="/quality/batches">Choose a batch to inspect</RecordLink>}
      filters={[
        { name: 'search', label: 'Inspection or batch' },
        {
          name: 'status',
          label: 'Status',
          options: INSPECTION_STATUSES.map((value) => ({ value, label: humanize(value) })),
        },
      ]}
      columns={[
        {
          header: 'Number',
          cell: (row) => (
            <RecordLink to={`/quality/inspections/${row.id}`}>{row.inspectionNumber}</RecordLink>
          ),
        },
        { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        { header: 'Batch', cell: (row) => row.batch.batchNumber },
        { header: 'Date', cell: (row) => day(row.inspectionDate) },
        { header: 'Inspected', cell: (row) => quantity(row.inspectedQuantity) },
        { header: 'Passed', cell: (row) => quantity(row.passedQuantity) },
        { header: 'Failed', cell: (row) => quantity(row.failedQuantity) },
        { header: 'Rework', cell: (row) => quantity(row.reworkQuantity) },
        { header: 'Inspector', cell: (row) => row.inspector.fullName },
      ]}
    />
  );
}
