import { dateTime, humanize } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { RECEIPT_STATUSES, type Receipt } from '@/features/procurement/procurement';
import { Badge, RecordLink } from '@/components/data-display/record';

export function Component() {
  return (
    <ListView<Receipt>
      domain="procurement"
      title="Goods receipts"
      description="Record a delivery from its purchase order."
      path="/procurement/goods-receipts"
      empty="Nothing has been received yet."
      filters={[
        { name: 'search', label: 'Receipt or PO number' },
        {
          name: 'status',
          label: 'Status',
          options: RECEIPT_STATUSES.map((value) => ({ value, label: humanize(value) })),
        },
      ]}
      columns={[
        {
          header: 'Number',
          cell: (row) => (
            <RecordLink to={`/procurement/receipts/${row.id}`}>{row.receiptNumber}</RecordLink>
          ),
        },
        { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        { header: 'Purchase order', cell: (row) => row.purchaseOrder.poNumber },
        { header: 'Supplier', cell: (row) => row.purchaseOrder.supplier.name },
        { header: 'Warehouse', cell: (row) => row.warehouse.warehouseCode },
        { header: 'Received', cell: (row) => (row.receivedAt ? dateTime(row.receivedAt) : '—') },
      ]}
    />
  );
}
