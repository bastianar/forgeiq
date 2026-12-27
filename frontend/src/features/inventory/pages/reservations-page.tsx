import {
  humanize,
  itemLabel,
  quantity,
  STOCK_LOOKUPS,
  type Reservation,
} from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';

export function Component() {
  return (
    <ListView<Reservation>
      title="Reservations"
      description="Stock set aside for production orders. It stays on hand but cannot be issued."
      path="/inventory/reservations"
      empty="Reservations appear once production orders are planned."
      filters={[
        { name: 'warehouseId', label: 'Warehouse', lookup: STOCK_LOOKUPS.warehouses },
        {
          name: 'status',
          label: 'Status',
          options: ['ACTIVE', 'PARTIALLY_CONSUMED', 'CONSUMED', 'RELEASED'].map((value) => ({
            value,
            label: humanize(value),
          })),
        },
      ]}
      columns={[
        { header: 'Item', cell: (row) => itemLabel(row.item) },
        { header: 'Warehouse', cell: (row) => row.warehouse.warehouseCode },
        { header: 'Production order', cell: (row) => row.productionOrderId.slice(0, 8) },
        { header: 'Status', cell: (row) => humanize(row.status) },
        { header: 'Reserved', cell: (row) => quantity(row.reservedQuantity) },
        { header: 'Consumed', cell: (row) => quantity(row.consumedQuantity) },
        { header: 'Released', cell: (row) => quantity(row.releasedQuantity) },
        { header: 'Outstanding', cell: (row) => quantity(row.outstandingQuantity) },
      ]}
    />
  );
}
