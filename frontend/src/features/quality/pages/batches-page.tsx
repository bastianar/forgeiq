import { RecordLink } from '@/components/data-display/record';
import { quantity } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { day } from '@/features/production/production';
import type { BatchDisposition } from '@/features/quality/quality';
import { useCan } from '@/stores/auth-store';

export function Component() {
  const canInspect = useCan('quality.inspect');
  return (
    <ListView<BatchDisposition>
      domain="quality"
      title="Batch dispositions"
      description="Where the units of each production batch are. Only passed units are usable stock."
      path="/quality/batches"
      empty="No production batches yet."
      filters={[
        { name: 'search', label: 'Batch or product' },
        {
          name: 'unresolved',
          label: 'Decision',
          options: [{ value: 'true', label: 'Not fully decided' }],
        },
      ]}
      columns={[
        {
          header: 'Batch',
          cell: (row) => (
            <RecordLink to={`/quality/inspections?search=${row.batchNumber}`}>
              {row.batchNumber}
            </RecordLink>
          ),
        },
        { header: 'Product', cell: (row) => `${row.product.sku} · ${row.product.name}` },
        { header: 'Date', cell: (row) => day(row.productionDate) },
        { header: 'Produced', cell: (row) => quantity(row.quantityProduced) },
        { header: 'Not inspected', cell: (row) => quantity(row.uninspected) },
        { header: 'Rework', cell: (row) => quantity(row.inRework) },
        { header: 'QC hold', cell: (row) => quantity(row.onHold) },
        { header: 'Passed', cell: (row) => quantity(row.passed) },
        { header: 'Quarantined', cell: (row) => quantity(row.quarantined) },
        {
          header: 'Action',
          cell: (row) =>
            canInspect && Number(row.uninspected) > 0 ? (
              <RecordLink to={`/quality/inspections/new?batch=${row.id}`}>Inspect</RecordLink>
            ) : (
              '—'
            ),
        },
      ]}
    />
  );
}
