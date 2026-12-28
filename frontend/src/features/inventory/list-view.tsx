import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { DataTable, Pagination, type Column } from '@/components/data-display/data-table';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { controlClass } from '@/components/ui/field';
import { fetchPage, useLookup, type Lookup } from '@/features/master-data/services/api';
import { useFilters } from '@/hooks/use-filters';
import { queryKeys } from '@/lib/query-keys';
import { toApiError } from '@/services/api-client';

export interface Filter {
  name: string;
  label: string;
  type?: 'search' | 'date';
  options?: { value: string; label: string }[];
  lookup?: Lookup;
}

function FilterControl({
  filter,
  value,
  onChange,
}: {
  filter: Filter;
  value: string;
  onChange: (value: string) => void;
}) {
  const lookup = useLookup(filter.lookup);
  const options = filter.options ?? lookup.data;
  return (
    <label className="text-sm font-medium">
      {filter.label}
      {options || filter.lookup ? (
        <select
          className={controlClass}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">All</option>
          {options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          type={filter.type ?? 'search'}
          className={controlClass}
          maxLength={100}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </label>
  );
}

interface ListViewProps<T> {
  title: string;
  description: string;
  path: string;
  filters: Filter[];
  columns: Column<T>[];
  empty: string;
  /** Cache domain, so changes elsewhere can refresh the right lists. */
  domain?: string;
  action?: ReactNode;
}

/** A read-only, filterable, paginated table of records. */
export function ListView<T extends { id: string }>({
  title,
  description,
  path,
  filters: config,
  columns,
  empty,
  domain = 'inventory',
  action,
}: ListViewProps<T>) {
  const filters = useFilters();
  const params: Record<string, string | number> = { page: filters.page };
  for (const { name } of config) {
    if (filters.get(name)) params[name] = filters.get(name);
  }
  const rows = useQuery({
    queryKey: queryKeys.list(domain, path, params),
    queryFn: () => fetchPage<T>(path, params),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title={title} description={description} />
      {action && <div className="mb-4">{action}</div>}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        {config.map((filter) => (
          <FilterControl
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
      </div>
      {rows.isPending ? (
        <LoadingState label={`Loading ${title.toLowerCase()}`} />
      ) : rows.isError ? (
        <ErrorState
          description={toApiError(rows.error).message}
          onRetry={() => void rows.refetch()}
        />
      ) : rows.data.data.length === 0 ? (
        <EmptyState
          title="Nothing to show"
          description={filters.active ? 'No record matches these filters.' : empty}
        />
      ) : (
        <>
          <DataTable<T>
            caption={title}
            rows={rows.data.data}
            rowKey={(row) => row.id}
            columns={columns}
          />
          <Pagination
            meta={rows.data.meta}
            onPage={(page) => filters.setFilter('page', String(page))}
          />
        </>
      )}
    </>
  );
}
