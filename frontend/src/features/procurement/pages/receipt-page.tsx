import { useParams } from 'react-router';
import { DataTable } from '@/components/data-display/data-table';
import { PageHeader } from '@/components/layout/page-header';
import { dateTime, quantity } from '@/features/inventory/inventory';
import { materialLabel, type Receipt } from '@/features/procurement/procurement';
import {
  Actions,
  Badge,
  Details,
  Pending,
  RecordLink,
  useRecord,
} from '@/components/data-display/record';
import { useCan } from '@/stores/auth-store';

export function Component() {
  const { id } = useParams();
  const canReceive = useCan('procurement.receive');
  const record = useRecord<Receipt>('/procurement/goods-receipts', id);
  const data = record.data;
  if (!data) return <Pending query={record} />;
  const url = (action: string) => `/procurement/goods-receipts/${data.id}/${action}`;

  return (
    <>
      <PageHeader title={data.receiptNumber} description="Goods receipt" />
      <Details
        rows={[
          ['Status', <Badge key="status" status={data.status} />],
          [
            'Purchase order',
            <RecordLink key="po" to={`/procurement/orders/${data.purchaseOrder.id}`}>
              {data.purchaseOrder.poNumber}
            </RecordLink>,
          ],
          ['Supplier', data.purchaseOrder.supplier.name],
          ['Warehouse', `${data.warehouse.warehouseCode} · ${data.warehouse.name}`],
          ['Recorded by', data.receivedBy?.fullName],
          ['Received', data.receivedAt ? dateTime(data.receivedAt) : 'Not confirmed yet'],
        ]}
      />
      <Actions
        actions={
          data.status === 'DRAFT' && canReceive
            ? [
                {
                  label: 'Confirm receipt',
                  url: url('confirm'),
                  confirm:
                    'Accepted quantities are added to Available stock. A confirmed receipt cannot be changed.',
                },
                {
                  label: 'Cancel receipt',
                  url: url('cancel'),
                  confirm: 'No stock is affected.',
                },
              ]
            : []
        }
      />
      <DataTable
        caption="Received materials"
        rows={data.items}
        rowKey={(row) => row.id}
        columns={[
          { header: 'Material', cell: (row) => materialLabel(row.purchaseOrderItem.material) },
          { header: 'Received', cell: (row) => quantity(row.receivedQuantity) },
          { header: 'Accepted', cell: (row) => quantity(row.acceptedQuantity) },
          { header: 'Rejected', cell: (row) => quantity(row.rejectedQuantity) },
        ]}
      />
    </>
  );
}
