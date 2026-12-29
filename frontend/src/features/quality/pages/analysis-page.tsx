import { useQuery } from '@tanstack/react-query';
import { DataTable } from '@/components/data-display/data-table';
import { Details, Pending, RecordLink } from '@/components/data-display/record';
import { Field } from '@/components/ui/field';
import { humanize, quantity } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { day } from '@/features/production/production';
import { SEVERITIES, type Analysis, type Defect } from '@/features/quality/quality';
import { useFilters } from '@/hooks/use-filters';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

const percent = (value: string | null) => (value === null ? 'N/A' : `${quantity(value)}%`);

function Summary() {
  const filters = useFilters();
  const params = {
    ...(filters.get('from') && { from: filters.get('from') }),
    ...(filters.get('to') && { to: filters.get('to') }),
  };
  const summary = useQuery({
    queryKey: queryKeys.list('quality', 'analysis', params),
    queryFn: () => apiRequest<Analysis>({ url: '/quality/analysis', params }),
    refetchOnMount: 'always',
  });
  const data = summary.data;

  return (
    <section className="mb-6">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field
          label="Produced from"
          type="date"
          value={filters.get('from')}
          onChange={(event) => filters.setFilter('from', event.target.value)}
        />
        <Field
          label="Produced to"
          type="date"
          value={filters.get('to')}
          onChange={(event) => filters.setFilter('to', event.target.value)}
        />
      </div>
      {!data ? (
        <Pending query={summary} />
      ) : (
        <div className="space-y-4">
          <Details
            rows={[
              ['Passed units', quantity(data.passed)],
              ['Quarantined units', quantity(data.failed)],
              ['Quality pass rate', percent(data.passRate)],
              ['Defect rate', percent(data.defectRate)],
            ]}
          />
          {data.byCategory.length === 0 ? (
            <p className="text-sm text-muted">No defects in this period.</p>
          ) : (
            <DataTable
              caption="Defect occurrences by category"
              rows={data.byCategory}
              rowKey={(row) => row.id}
              columns={[
                { header: 'Category', cell: (row) => row.name },
                { header: 'Severity', cell: (row) => humanize(row.severity) },
                { header: 'Occurrences', cell: (row) => quantity(row.quantity) },
              ]}
            />
          )}
        </div>
      )}
      <h2 className="mt-6 text-lg font-semibold">Defect records</h2>
    </section>
  );
}

export function Component() {
  return (
    <ListView<Defect>
      domain="quality"
      title="Defect analysis"
      description="Final results by production date. Units in rework or waiting are not counted."
      action={<Summary />}
      path="/quality/defects"
      empty="No defects recorded."
      filters={[
        {
          name: 'severity',
          label: 'Severity',
          options: SEVERITIES.map((value) => ({ value, label: humanize(value) })),
        },
      ]}
      columns={[
        { header: 'Date', cell: (row) => day(row.inspection.inspectionDate) },
        {
          header: 'Inspection',
          cell: (row) => (
            <RecordLink to={`/quality/inspections/${row.inspection.id}`}>
              {row.inspection.inspectionNumber}
            </RecordLink>
          ),
        },
        { header: 'Batch', cell: (row) => row.inspection.batch.batchNumber },
        { header: 'Product', cell: (row) => row.inspection.batch.product.name },
        { header: 'Defect', cell: (row) => row.category.name },
        { header: 'Severity', cell: (row) => humanize(row.category.severity) },
        { header: 'Occurrences', cell: (row) => quantity(row.quantity) },
      ]}
    />
  );
}
