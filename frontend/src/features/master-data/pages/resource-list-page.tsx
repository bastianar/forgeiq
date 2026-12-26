import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { DataTable, Pagination } from '@/components/data-display/data-table';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { controlClass } from '@/components/ui/field';
import type { FilterConfig, ResourceConfig } from '@/features/master-data/resources';
import { fetchPage, useLookup, type MasterRecord } from '@/features/master-data/services/api';
import { useFilters } from '@/hooks/use-filters';
import { queryKeys } from '@/lib/query-keys';
import { toApiError } from '@/services/api-client';
import { useCan } from '@/stores/auth-store';

function Filter({
  filter,
  value,
  onChange,
}: {
  filter: FilterConfig;
  value: string;
  onChange: (value: string) => void;
}) {
  const lookup = useLookup(filter.lookup);
  const options = filter.options ?? lookup.data ?? [];
  return (
    <label className="text-sm font-medium">
      {filter.label}
      <select
        className={controlClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">All</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ResourceListPage({ resource }: { resource: ResourceConfig }) {
  const filters = useFilters();
  const canCreate = useCan(resource.create);
  const params: Record<string, string | number> = { page: filters.page };
  for (const name of ['search', ...resource.filters.map((filter) => filter.name)]) {
    if (filters.get(name)) params[name] = filters.get(name);
  }
  const records = useQuery({
    queryKey: queryKeys.list('master', resource.path, params),
    queryFn: () => fetchPage(resource.path, params),
    placeholderData: keepPreviousData,
  });
  const title = resource.title;

  return (
    <>
      <PageHeader title={title} description={resource.description} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">
          Search
          <input
            type="search"
            className={controlClass}
            value={filters.get('search')}
            placeholder={resource.searchHint}
            maxLength={100}
            onChange={(event) => filters.setFilter('search', event.target.value)}
          />
        </label>
        {resource.filters.map((filter) => (
          <Filter
            key={filter.name}
            filter={filter}
            value={filters.get(filter.name)}
            onChange={(value) => filters.setFilter(filter.name, value)}
          />
        ))}
        {filters.active && (
          <Button variant="ghost" onClick={filters.reset}>
            Reset filters
          </Button>
        )}
        {canCreate && (
          <Link
            to={`${resource.path}/new`}
            className="ml-auto inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            New {resource.singular}
          </Link>
        )}
      </div>

      {records.isPending ? (
        <LoadingState label={`Loading ${title.toLowerCase()}`} />
      ) : records.isError ? (
        <ErrorState
          description={toApiError(records.error).message}
          onRetry={() => void records.refetch()}
        />
      ) : records.data.data.length === 0 ? (
        <EmptyState
          title={`No ${title.toLowerCase()} found`}
          description={
            filters.active ? 'No record matches these filters.' : 'No record has been added yet.'
          }
        />
      ) : (
        <>
          <DataTable<MasterRecord>
            caption={title}
            rows={records.data.data}
            rowKey={(record) => record.id}
            columns={resource.columns.map((column) => ({
              header: column.header,
              cell: (record) =>
                column.link ? (
                  <Link
                    to={`${resource.path}/${record.id}`}
                    className="font-medium text-primary underline"
                  >
                    {column.value(record)}
                  </Link>
                ) : (
                  column.value(record)
                ),
            }))}
          />
          <Pagination
            meta={records.data.meta}
            onPage={(page) => filters.setFilter('page', String(page))}
          />
        </>
      )}
    </>
  );
}
