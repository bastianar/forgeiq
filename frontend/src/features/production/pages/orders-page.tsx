import { Link } from 'react-router';
import { Badge, linkClass, RecordLink } from '@/components/data-display/record';
import { humanize, quantity } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import {
  day,
  ORDER_STATUSES,
  PRIORITIES,
  PRODUCTION_LOOKUPS,
  type OrderRow,
} from '@/features/production/production';
import { useCan } from '@/stores/auth-store';

const options = (values: readonly string[]) =>
  values.map((value) => ({ value, label: humanize(value) }));

export function Component() {
  const canCreate = useCan('production.create');
  return (
    <ListView<OrderRow>
      domain="production"
      title="Production orders"
      description="What is to be made, on which line, and how far it has come."
      path="/production/orders"
      empty="No production orders yet."
      action={
        canCreate && (
          <Link to="/production/orders/new" className={linkClass}>
            New production order
          </Link>
        )
      }
      filters={[
        { name: 'search', label: 'Number or product' },
        { name: 'status', label: 'Status', options: options(ORDER_STATUSES) },
        { name: 'priority', label: 'Priority', options: options(PRIORITIES) },
        { name: 'productionLineId', label: 'Line', lookup: PRODUCTION_LOOKUPS.lines },
      ]}
      columns={[
        {
          header: 'Number',
          cell: (row) => (
            <RecordLink to={`/production/orders/${row.id}`}>{row.orderNumber}</RecordLink>
          ),
        },
        { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        { header: 'Priority', cell: (row) => humanize(row.priority) },
        { header: 'Product', cell: (row) => `${row.product.sku} · ${row.product.name}` },
        { header: 'Line', cell: (row) => row.productionLine.lineCode },
        {
          header: 'Produced / target',
          cell: (row) => `${quantity(row.producedQuantity)} / ${quantity(row.targetQuantity)}`,
        },
        { header: 'Planned start', cell: (row) => day(row.plannedStartDate) },
      ]}
    />
  );
}
