import {
  humanize,
  itemLabel,
  quantity,
  STATUSES,
  STOCK_LOOKUPS,
  type Balance,
} from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { StatusBadge } from '@/features/inventory/status-badge';

export function Component() {
  return (
    <ListView<Balance>
      title="Stock balances"
      description="Stock per item, warehouse and status. Only Available stock can be issued."
      path="/inventory/balances"
      empty="No stock has been received yet."
      filters={[
        { name: 'search', label: 'Search item' },
        { name: 'warehouseId', label: 'Warehouse', lookup: STOCK_LOOKUPS.warehouses },
        {
          name: 'status',
          label: 'Status',
          options: STATUSES.map((value) => ({ value, label: humanize(value) })),
        },
      ]}
      columns={[
        { header: 'Item', cell: (row) => itemLabel(row.item) },
        { header: 'Warehouse', cell: (row) => row.warehouse.warehouseCode },
        { header: 'Status', cell: (row) => <StatusBadge status={row.status} /> },
        {
          header: 'On hand',
          cell: (row) => `${quantity(row.quantityOnHand)} ${row.item.unit}`,
        },
        { header: 'Reserved', cell: (row) => quantity(row.quantityReserved) },
        { header: 'Available to issue', cell: (row) => quantity(row.quantityAvailable) },
      ]}
    />
  );
}
