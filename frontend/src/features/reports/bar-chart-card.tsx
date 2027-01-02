import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState } from '@/components/feedback/states';
import { Card } from '@/components/ui/card';

const COLOURS = ['var(--muted)', 'var(--primary)'];

export interface Series {
  key: string;
  label: string;
}

/** A bar chart with the same figures available as a table. */
export function BarChartCard({
  title,
  unit,
  data,
  category,
  series,
}: {
  title: string;
  unit: string;
  data: Record<string, string | number>[];
  category: { key: string; label: string };
  series: Series[];
}) {
  const points = data.map((row) => ({
    ...row,
    ...Object.fromEntries(series.map((s) => [s.key, Number(row[s.key])])),
  }));
  return (
    <Card>
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-2 text-sm text-muted">{unit}</p>
      {data.length === 0 ? (
        <EmptyState title="Nothing to chart" description="No data for this period." />
      ) : (
        <>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={points} title={title}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey={category.key} stroke="var(--muted)" fontSize={12} />
                <YAxis stroke="var(--muted)" fontSize={12} width={56} />
                <Tooltip
                  cursor={{ fill: 'var(--accent)' }}
                  contentStyle={{
                    background: 'var(--surface)',
                    borderColor: 'var(--border)',
                    color: 'var(--foreground)',
                  }}
                />
                {series.length > 1 && <Legend />}
                {series.map((s, index) => (
                  <Bar
                    key={s.key}
                    dataKey={s.key}
                    name={s.label}
                    fill={series.length === 1 ? 'var(--primary)' : COLOURS[index]}
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer">Show figures</summary>
            <div className="max-h-64 overflow-auto">
              <table className="w-full text-left">
                <caption className="sr-only">{title}</caption>
                <thead>
                  <tr>
                    <th scope="col">{category.label}</th>
                    {series.map((s) => (
                      <th key={s.key} scope="col">
                        {s.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.map((row) => (
                    <tr key={String(row[category.key])}>
                      <th scope="row" className="font-normal">
                        {row[category.key]}
                      </th>
                      {series.map((s) => (
                        <td key={s.key}>{row[s.key]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </Card>
  );
}
