import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { DataTable, Pagination } from '@/components/data-display/data-table';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { controlClass } from '@/components/ui/field';
import { useFilters } from '@/hooks/use-filters';
import { queryKeys } from '@/lib/query-keys';
import { apiPage, toApiError } from '@/services/api-client';

interface AuditLog {
  id: string;
  action: string;
  module: string;
  entityType: string;
  previousValue: unknown;
  newValue: unknown;
  ipAddress: string | null;
  createdAt: string;
  user: { fullName: string; email: string } | null;
}

const time = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  timeZone: 'Asia/Jakarta',
});

const DATE_FILTERS = [
  ['startDate', 'From'],
  ['endDate', 'To'],
] as const;

export function Component() {
  const filters = useFilters();
  const params: Record<string, string | number> = { page: filters.page };
  for (const name of ['module', 'startDate', 'endDate']) {
    if (filters.get(name)) params[name] = filters.get(name);
  }
  const logs = useQuery({
    queryKey: queryKeys.list('audit', 'list', params),
    queryFn: () => apiPage<AuditLog>({ url: '/audit-logs', params }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="Audit log" description="Sensitive operations. Times are Asia/Jakarta." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">
          Module
          <select
            className={controlClass}
            value={filters.get('module')}
            onChange={(event) => filters.setFilter('module', event.target.value)}
          >
            <option value="">All</option>
            <option value="auth">Authentication</option>
            <option value="users">Users and roles</option>
            <option value="employees">Workforce</option>
            <option value="inventory">Inventory</option>
            <option value="production">Production</option>
            <option value="quality">Quality</option>
            <option value="maintenance">Maintenance</option>
            <option value="procurement">Procurement</option>
          </select>
        </label>
        {DATE_FILTERS.map(([name, label]) => (
          <label key={name} className="text-sm font-medium">
            {label}
            <input
              type="date"
              className={controlClass}
              value={filters.get(name)}
              onChange={(event) => filters.setFilter(name, event.target.value)}
            />
          </label>
        ))}
        {filters.active && (
          <Button variant="ghost" onClick={filters.reset}>
            Reset filters
          </Button>
        )}
      </div>

      {logs.isPending ? (
        <LoadingState label="Loading audit log" />
      ) : logs.isError ? (
        <ErrorState
          description={toApiError(logs.error).message}
          onRetry={() => void logs.refetch()}
        />
      ) : logs.data.data.length === 0 ? (
        <EmptyState title="No entries" description="No audit entry matches these filters." />
      ) : (
        <>
          <DataTable<AuditLog>
            caption="Audit log entries"
            rows={logs.data.data}
            rowKey={(log) => log.id}
            columns={[
              { header: 'Time', cell: (log) => time.format(new Date(log.createdAt)) },
              { header: 'User', cell: (log) => log.user?.email ?? 'Unknown' },
              { header: 'Action', cell: (log) => log.action },
              { header: 'Record', cell: (log) => log.entityType },
              {
                header: 'Details',
                cell: (log) => (
                  <details>
                    <summary className="cursor-pointer text-primary">View</summary>
                    <pre className="mt-2 max-w-md overflow-x-auto text-xs">
                      {JSON.stringify(
                        {
                          before: log.previousValue,
                          after: log.newValue,
                          ipAddress: log.ipAddress,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  </details>
                ),
              },
            ]}
          />
          <Pagination
            meta={logs.data.meta}
            onPage={(page) => filters.setFilter('page', String(page))}
          />
        </>
      )}
    </>
  );
}
