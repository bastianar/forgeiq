import { useParams } from 'react-router';
import { DataTable } from '@/components/data-display/data-table';
import { Details, Pending, RecordLink, useRecord } from '@/components/data-display/record';
import { PageHeader } from '@/components/layout/page-header';
import { quantity } from '@/features/inventory/inventory';
import { day, type Batch } from '@/features/production/production';

export function Component() {
  const { id } = useParams();
  const record = useRecord<Batch>('/production/batches', id);
  const data = record.data;
  if (!data) return <Pending query={record} />;

  return (
    <>
      <PageHeader title={data.batchNumber} description="Production batch" />
      <Details
        rows={[
          ['Product', `${data.product.sku} · ${data.product.name}`],
          [
            'Production order',
            <RecordLink key="mo" to={`/production/orders/${data.productionOrder.id}`}>
              {data.productionOrder.orderNumber}
            </RecordLink>,
          ],
          ['Quantity', `${quantity(data.quantityProduced)} ${data.product.unit}`],
          ['Production date', day(data.productionDate)],
        ]}
      />
      <h2 className="mt-6 mb-2 text-lg font-semibold">Recorded output</h2>
      <DataTable
        caption="Results in this batch"
        rows={data.results}
        rowKey={(row) => row.id}
        columns={[
          { header: 'Date', cell: (row) => day(row.productionDate) },
          {
            header: 'Shift',
            cell: (row) => `${day(row.schedule.workDate)} · ${row.schedule.shift.name}`,
          },
          { header: 'Recorded by', cell: (row) => row.employee?.fullName ?? '—' },
          { header: 'Quantity', cell: (row) => quantity(row.producedQuantity) },
          { header: 'Notes', cell: (row) => row.notes ?? '—' },
        ]}
      />
    </>
  );
}
