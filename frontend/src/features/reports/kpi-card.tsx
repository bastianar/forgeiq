import { Card } from '@/components/ui/card';
import { rate, type Kpi } from '@/features/reports/reports';

export function StatCard({
  label,
  value,
  note,
}: {
  label: string;
  value: string | number;
  note?: string | undefined;
}) {
  return (
    <Card>
      <h3 className="text-sm text-muted">{label}</h3>
      <p className="mt-1 text-xl font-semibold break-words 2xl:text-2xl">{value}</p>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
    </Card>
  );
}

/** A percentage that says when it is provisional or cannot be calculated, and why. */
export function KpiCard({ label, kpi, note }: { label: string; kpi: Kpi; note?: string }) {
  return (
    <StatCard
      label={label}
      value={rate(kpi)}
      note={kpi.status === 'PROVISIONAL' ? `Provisional. ${kpi.reason}` : (kpi.reason ?? note)}
    />
  );
}

export const gridClass = 'grid gap-4 sm:grid-cols-2 xl:grid-cols-4';
