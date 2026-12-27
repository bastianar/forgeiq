import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { DataTable } from '@/components/data-display/data-table';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Card } from '@/components/ui/card';
import {
  itemLabel,
  money,
  quantity,
  STATUSES,
  humanize,
  type ItemStock,
  type Summary,
} from '@/features/inventory/inventory';
import { fetchPage } from '@/features/master-data/services/api';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest, toApiError } from '@/services/api-client';

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Card>
      <h2 className="text-sm text-muted">{label}</h2>
      <p className="mt-1 text-xl font-semibold">{value}</p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </Card>
  );
}

export function Component() {
  const summary = useQuery({
    queryKey: queryKeys.list('inventory', 'summary'),
    queryFn: () => apiRequest<Summary>({ url: '/inventory/summary' }),
  });
  const params = { lowStock: 'true', limit: 10 };
  const low = useQuery({
    queryKey: queryKeys.list('inventory', 'low-stock', params),
    queryFn: () => fetchPage<ItemStock>('/inventory/items', params),
  });
  const failed = summary.error ?? low.error;

  const header = (
    <PageHeader
      title="Inventory overview"
      description="Stock value in IDR at unit cost (materials) and standard cost (products)."
    />
  );
  if (failed) {
    return (
      <>
        {header}
        <ErrorState
          description={toApiError(failed).message}
          onRetry={() => void Promise.all([summary.refetch(), low.refetch()])}
        />
      </>
    );
  }
  if (!summary.data || !low.data) {
    return (
      <>
        {header}
        <LoadingState label="Loading inventory overview" />
      </>
    );
  }

  const { byWarehouse, ...totals } = summary.data;
  const warehouses = [...new Map(byWarehouse.map((row) => [row.warehouseId, row])).values()];
  const valueOf = (warehouseId: string, status: string) =>
    byWarehouse.find((row) => row.warehouseId === warehouseId && row.status === status)?.value;

  return (
    <>
      {header}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Figure
          label="Inventory value"
          value={money(totals.inventoryValue)}
          note="All statuses, physical on hand"
        />
        <Figure
          label="Available value"
          value={money(totals.availableValue)}
          note="Available on hand, including reserved"
        />
        <Figure
          label="Issuable value"
          value={money(totals.issuableValue)}
          note="Available and not reserved"
        />
        <Figure
          label="Low-stock materials"
          value={String(totals.lowStockCount)}
          note="Available to issue is below the minimum"
        />
      </div>

      <h2 className="mb-2 text-lg font-semibold">Value by warehouse and status</h2>
      {warehouses.length === 0 ? (
        <EmptyState title="No stock yet" description="No stock has been received." />
      ) : (
        <DataTable<(typeof warehouses)[number]>
          caption="Value by warehouse and status"
          rows={warehouses}
          rowKey={(row) => row.warehouseId}
          columns={[
            { header: 'Warehouse', cell: (row) => `${row.warehouseCode} · ${row.warehouseName}` },
            ...STATUSES.map((status) => ({
              header: humanize(status),
              cell: (row: (typeof warehouses)[number]) =>
                money(valueOf(row.warehouseId, status) ?? '0'),
            })),
          ]}
        />
      )}

      <h2 className="mt-6 mb-2 text-lg font-semibold">Materials below minimum stock</h2>
      {low.data.data.length === 0 ? (
        <EmptyState title="Stock levels are fine" description="No material is below minimum." />
      ) : (
        <>
          <DataTable<ItemStock>
            caption="Materials below minimum stock"
            rows={low.data.data}
            rowKey={(row) => row.id}
            columns={[
              {
                header: 'Material',
                cell: (row) => (
                  <Link
                    to={`/inventory/balances?search=${encodeURIComponent(row.code)}`}
                    className="font-medium text-primary underline"
                  >
                    {itemLabel(row)}
                  </Link>
                ),
              },
              {
                header: 'Available to issue',
                cell: (row) => `${quantity(row.quantityAvailable)} ${row.unit}`,
              },
              { header: 'Minimum', cell: (row) => quantity(row.minimumStock ?? '0') },
            ]}
          />
          {totals.lowStockCount > low.data.data.length && (
            <p className="mt-2 text-sm text-muted">
              Showing {low.data.data.length} of {totals.lowStockCount}.
            </p>
          )}
        </>
      )}
    </>
  );
}
