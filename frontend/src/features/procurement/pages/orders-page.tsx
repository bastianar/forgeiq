import { humanize, money } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { ORDER_STATUSES, type Order } from '@/features/procurement/procurement';
import { Badge, RecordLink } from '@/components/data-display/record';

export function Component() {
  return (
    <ListView<Order>
      domain="procurement"
      title="Purchase orders"
      description="Create an order from an approved requisition."
      path="/procurement/purchase-orders"
      empty="No purchase orders yet."
      filters={[
        { name: 'search', label: 'Number or supplier' },
        {
          name: 'status',
          label: 'Status',
          options: ORDER_STATUSES.map((value) => ({ value, label: humanize(value) })),
        },
      ]}
      columns={[
        {
          header: 'Number',
          cell: (row) => (
            <RecordLink to={`/procurement/orders/${row.id}`}>{row.poNumber}</RecordLink>
          ),
        },
        { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        { header: 'Supplier', cell: (row) => row.supplier.name },
        { header: 'Order date', cell: (row) => row.orderDate.slice(0, 10) },
        { header: 'Total', cell: (row) => money(row.totalAmount) },
      ]}
    />
  );
}
