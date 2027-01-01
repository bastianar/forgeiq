import { keepPreviousData, useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { useState } from 'react';
import { DataTable, Pagination } from '@/components/data-display/data-table';
import { FormError } from '@/components/feedback/form-message';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Field, SelectField } from '@/components/ui/field';
import { REPORT_TYPES, rupiah } from '@/features/reports/reports';
import { useFilters } from '@/hooks/use-filters';
import { queryKeys } from '@/lib/query-keys';
import { apiPage, http, toApiError } from '@/services/api-client';
import { useCan, useCurrentUser } from '@/stores/auth-store';
import type { PaginationMeta } from '@/types/api';

type Row = Record<string, string | null>;
interface ReportMeta extends PaginationMeta {
  period: { from: string; to: string } | null;
  columns: { key: string; label: string; numeric?: true }[];
}

const show = (value: string | null, key: string, numeric?: true) => {
  if (value === null) return '—';
  if (!numeric) return value.includes('_') ? value.replaceAll('_', ' ') : value;
  return ['unitCost', 'value', 'total'].includes(key)
    ? rupiah(value)
    : Number(value).toLocaleString('id-ID');
};

/** An error body arrives as a Blob too; read it so the server's message shows. */
async function readError(error: unknown): Promise<never> {
  if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
    const text = await error.response.data.text();
    try {
      error.response.data = JSON.parse(text);
    } catch {
      // Not JSON: keep the generic message.
    }
  }
  throw toApiError(error);
}

async function download(url: string, params: Record<string, string>) {
  const response = await http.get<Blob>(url, { params, responseType: 'blob' }).catch(readError);
  const name = /filename="?([^";]+)/.exec(String(response.headers['content-disposition']))?.[1];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(response.data);
  link.download = name ?? 'forgeiq-report.csv';
  link.click();
  URL.revokeObjectURL(link.href);
}

export function Component() {
  const user = useCurrentUser();
  const canExport = useCan('reports.export');
  const filters = useFilters();
  const types = REPORT_TYPES.filter((t) => user?.permissions.includes(t.permission));
  const type = types.find((t) => t.value === filters.get('type'))?.value ?? types[0]?.value;
  const params: Record<string, string> = {};
  for (const name of ['search', 'from', 'to', 'sortBy', 'sortOrder']) {
    if (filters.get(name)) params[name] = filters.get(name);
  }
  const report = useQuery({
    queryKey: queryKeys.list('dashboard', `report-${type}`, { ...params, page: filters.page }),
    queryFn: () =>
      apiPage<Row>({ url: `/reports/${type}`, params: { ...params, page: filters.page } }),
    enabled: type !== undefined,
    placeholderData: keepPreviousData,
    refetchOnMount: 'always',
  });
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (!type) {
    return <EmptyState title="No reports" description="Your role reads no reportable data." />;
  }
  const meta = report.data?.meta as ReportMeta | undefined;
  const rows = report.data?.data ?? [];

  async function exportCsv() {
    setBusy(true);
    setFailure(null);
    try {
      await download(`/reports/${type}/export`, params);
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Reports"
        description="Dates are in Asia/Jakarta. Money is in Indonesian rupiah."
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <SelectField
          label="Report"
          value={type}
          // Columns differ between reports, so nothing carries over.
          onChange={(event) => filters.replace({ type: event.target.value })}
        >
          {types.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </SelectField>
        <Field
          label="Search"
          type="search"
          maxLength={100}
          value={filters.get('search')}
          onChange={(event) => filters.setFilter('search', event.target.value)}
        />
        {type !== 'inventory' && (
          <>
            <Field
              label="From"
              type="date"
              value={filters.get('from') || (meta?.period?.from ?? '')}
              onChange={(event) => filters.setFilter('from', event.target.value)}
            />
            <Field
              label="To"
              type="date"
              value={filters.get('to') || (meta?.period?.to ?? '')}
              onChange={(event) => filters.setFilter('to', event.target.value)}
            />
          </>
        )}
        <SelectField
          label="Sort by"
          value={filters.get('sortBy')}
          onChange={(event) => filters.setFilter('sortBy', event.target.value)}
        >
          <option value="">{meta?.columns[0]?.label ?? 'Default'}</option>
          {meta?.columns.slice(1).map((column) => (
            <option key={column.key} value={column.key}>
              {column.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Order"
          value={filters.get('sortOrder')}
          onChange={(event) => filters.setFilter('sortOrder', event.target.value)}
        >
          <option value="">Ascending</option>
          <option value="desc">Descending</option>
        </SelectField>
        {canExport && (
          <Button variant="outline" disabled={busy} onClick={() => void exportCsv()}>
            Export CSV
          </Button>
        )}
      </div>
      <FormError error={failure} />
      {report.isError ? (
        <ErrorState
          description={toApiError(report.error).message}
          onRetry={() => void report.refetch()}
        />
      ) : !meta ? (
        <LoadingState label="Loading report" />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing to show" description="No record matches these filters." />
      ) : (
        <>
          <DataTable<Row>
            caption="Report"
            rows={rows}
            rowKey={(row) => Object.values(row).join('|')}
            columns={meta.columns.map((column) => ({
              header: column.label,
              cell: (row) => show(row[column.key] ?? null, column.key, column.numeric),
            }))}
          />
          <Pagination meta={meta} onPage={(page) => filters.setFilter('page', String(page))} />
        </>
      )}
    </>
  );
}
