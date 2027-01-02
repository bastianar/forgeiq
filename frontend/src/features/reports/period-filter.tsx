import { Button } from '@/components/ui/button';
import { Field, SelectField } from '@/components/ui/field';
import { LOOKUPS, useLookup } from '@/features/master-data/services/api';
import { useFilters } from '@/hooks/use-filters';

/** Dates and, where useful, the production line. Kept in the URL. */
export function usePeriodParams() {
  const filters = useFilters();
  const params: Record<string, string> = {};
  for (const name of ['from', 'to', 'productionLineId']) {
    if (filters.get(name)) params[name] = filters.get(name);
  }
  return { filters, params };
}

export function PeriodFilter({
  filters,
  period,
  withLine,
}: {
  filters: ReturnType<typeof useFilters>;
  period: { from: string; to: string } | undefined;
  withLine: boolean;
}) {
  const lines = useLookup(LOOKUPS.lines, withLine);
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <Field
        label="From"
        type="date"
        value={filters.get('from') || (period?.from ?? '')}
        onChange={(event) => filters.setFilter('from', event.target.value)}
      />
      <Field
        label="To"
        type="date"
        value={filters.get('to') || (period?.to ?? '')}
        onChange={(event) => filters.setFilter('to', event.target.value)}
      />
      {withLine && (
        <SelectField
          label="Production line"
          value={filters.get('productionLineId')}
          onChange={(event) => filters.setFilter('productionLineId', event.target.value)}
        >
          <option value="">All</option>
          {lines.data?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
      )}
      {filters.active && (
        <Button variant="ghost" onClick={filters.reset}>
          Reset filters
        </Button>
      )}
    </div>
  );
}
