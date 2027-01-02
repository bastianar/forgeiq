import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { DataTable } from '@/components/data-display/data-table';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { quantity } from '@/features/inventory/inventory';
import { gridClass, KpiCard } from '@/features/reports/kpi-card';
import { PeriodFilter, usePeriodParams } from '@/features/reports/period-filter';
import { rate, type Dashboard, type Kpi, type OeeReport } from '@/features/reports/reports';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest, toApiError } from '@/services/api-client';

const cell = (kpi: Kpi) => `${rate(kpi)}${kpi.status === 'PROVISIONAL' ? ' (provisional)' : ''}`;

export function Component() {
  const { filters, params } = usePeriodParams();
  const report = useQuery({
    queryKey: queryKeys.list('dashboard', 'oee', params),
    queryFn: () =>
      apiRequest<OeeReport & { period: Dashboard['period'] }>({ url: '/analytics/oee', params }),
    placeholderData: keepPreviousData,
    refetchOnMount: 'always',
  });
  const data = report.data;

  return (
    <>
      <PageHeader
        title="OEE"
        description="Availability × performance × quality of confirmed shifts that have ended."
      />
      <PeriodFilter filters={filters} period={data?.period} withLine />
      {report.isError ? (
        <ErrorState
          description={toApiError(report.error).message}
          onRetry={() => void report.refetch()}
        />
      ) : !data ? (
        <LoadingState label="Loading OEE" />
      ) : (
        <>
          <div className={gridClass}>
            <KpiCard label="OEE" kpi={data.total.oee} />
            <KpiCard
              label="Availability"
              kpi={data.total.availability}
              note={`${data.total.operatingMinutes} of ${data.total.plannedMinutes} planned minutes`}
            />
            <KpiCard
              label="Performance"
              kpi={data.total.performance}
              note="Ideal cycle time × output ÷ operating time"
            />
            <KpiCard label="Quality" kpi={data.total.quality} note="Passed ÷ decided output" />
          </div>
          <h2 className="mt-6 mb-2 text-lg font-semibold">By production line</h2>
          {data.lines.length === 0 ? (
            <EmptyState
              title="No shifts"
              description="No confirmed shift has ended in this period."
            />
          ) : (
            <DataTable
              caption="OEE by production line"
              rows={data.lines}
              rowKey={(row) => row.line.id}
              columns={[
                { header: 'Line', cell: (row) => `${row.line.lineCode} · ${row.line.name}` },
                { header: 'OEE', cell: (row) => cell(row.oee) },
                { header: 'Availability', cell: (row) => cell(row.availability) },
                { header: 'Performance', cell: (row) => cell(row.performance) },
                { header: 'Quality', cell: (row) => cell(row.quality) },
                { header: 'Downtime', cell: (row) => `${row.downtimeMinutes} min` },
                { header: 'Output', cell: (row) => quantity(row.output) },
              ]}
            />
          )}
        </>
      )}
    </>
  );
}
