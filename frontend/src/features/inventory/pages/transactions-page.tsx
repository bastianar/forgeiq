import {
  dateTime,
  humanize,
  itemLabel,
  quantity,
  STOCK_LOOKUPS,
  TRANSACTION_TYPES,
  type Transaction,
} from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { StatusBadge } from '@/features/inventory/status-badge';

export function Component() {
  return (
    <ListView<Transaction>
      title="Stock transactions"
      description="The permanent record of every stock change. Times are Asia/Jakarta."
      path="/inventory/transactions"
      empty="No stock movement has been recorded yet."
      filters={[
        { name: 'search', label: 'Search item' },
        { name: 'warehouseId', label: 'Warehouse', lookup: STOCK_LOOKUPS.warehouses },
        {
          name: 'type',
          label: 'Type',
          options: TRANSACTION_TYPES.map((value) => ({ value, label: humanize(value) })),
        },
        { name: 'dateFrom', label: 'From', type: 'date' },
        { name: 'dateTo', label: 'To', type: 'date' },
      ]}
      columns={[
        { header: 'Time', cell: (row) => dateTime(row.createdAt) },
        { header: 'Type', cell: (row) => humanize(row.transactionType) },
        { header: 'Item', cell: (row) => itemLabel(row.item) },
        { header: 'Warehouse', cell: (row) => row.warehouse.warehouseCode },
        { header: 'Quantity', cell: (row) => `${quantity(row.quantity)} ${row.item.unit}` },
        {
          header: 'Status',
          cell: (row) => (
            <span className="flex flex-wrap items-center gap-1">
              {row.fromStatus && <StatusBadge status={row.fromStatus} />}
              {row.fromStatus && row.toStatus && <span aria-label="to">→</span>}
              {row.toStatus && <StatusBadge status={row.toStatus} />}
            </span>
          ),
        },
        { header: 'Notes', cell: (row) => row.notes ?? '—' },
        { header: 'By', cell: (row) => row.createdBy.fullName },
      ]}
    />
  );
}
