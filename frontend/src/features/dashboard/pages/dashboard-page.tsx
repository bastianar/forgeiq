import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Card } from '@/components/ui/card';
import { humanize, quantity } from '@/features/inventory/inventory';
import { moment } from '@/features/maintenance/maintenance';
import { BarChartCard } from '@/features/reports/bar-chart-card';
import { gridClass, KpiCard, StatCard } from '@/features/reports/kpi-card';
import { PeriodFilter, usePeriodParams } from '@/features/reports/period-filter';
import { rupiah, type Activity, type Dashboard, type Sections } from '@/features/reports/reports';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest, toApiError } from '@/services/api-client';

const total = (counts: Record<string, number>, ...keys: string[]) =>
  keys.reduce((sum, key) => sum + (counts[key] ?? 0), 0);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function Content({ sections }: { sections: Sections }) {
  const { oee, production, quality, inventory, maintenance, procurement, employees } = sections;
  return (
    <>
      {(production || oee || quality) && (
        <Section title="Production and quality">
          <div className={gridClass}>
            {oee && <KpiCard label="OEE" kpi={oee.total.oee} />}
            {production && (
              <KpiCard
                label="Production achievement"
                kpi={production.achievement}
                note={`${quantity(production.actual)} of ${quantity(production.planned)} planned`}
              />
            )}
            {quality && <KpiCard label="Quality pass rate" kpi={quality.passRate} />}
            {quality && <KpiCard label="Defect rate" kpi={quality.defectRate} />}
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            {production && (
              <BarChartCard
                title="Planned and produced"
                unit="Quantity per work date, ended shifts"
                data={production.trend}
                category={{ key: 'date', label: 'Date' }}
                series={[
                  { key: 'planned', label: 'Planned' },
                  { key: 'actual', label: 'Produced' },
                ]}
              />
            )}
            {quality && (
              <BarChartCard
                title="Defects by category"
                unit="Occurrences"
                data={quality.byCategory.map(({ name, quantity: q }) => ({ name, quantity: q }))}
                category={{ key: 'name', label: 'Category' }}
                series={[{ key: 'quantity', label: 'Occurrences' }]}
              />
            )}
          </div>
        </Section>
      )}
      {inventory && (
        <Section title="Inventory (current stock)">
          <div className={gridClass}>
            <StatCard label="Inventory value" value={rupiah(inventory.inventoryValue)} />
            <StatCard
              label="Available value"
              value={rupiah(inventory.availableValue)}
              note={`${rupiah(inventory.unreservedValue)} unreserved`}
            />
            <StatCard label="Low-stock materials" value={inventory.lowStockCount} />
            <StatCard label="Inventory turnover" value="N/A" note={inventory.turnover.reason} />
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <BarChartCard
              title="Value by status"
              unit="IDR millions"
              data={inventory.valueByStatus.map((row) => ({
                status: humanize(row.status),
                value: Math.round(Number(row.value) / 1_000_000),
              }))}
              category={{ key: 'status', label: 'Status' }}
              series={[{ key: 'value', label: 'IDR millions' }]}
            />
            <Card>
              <h3 className="mb-2 font-semibold">Lowest stock</h3>
              {inventory.lowStock.length === 0 ? (
                <p className="text-sm text-muted">No material is below its minimum.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {inventory.lowStock.map((item) => (
                    <li key={item.id}>
                      {item.materialCode} · {item.name}: {quantity(item.available)} of{' '}
                      {quantity(item.minimumStock)} {item.unit}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </Section>
      )}
      {maintenance && (
        <Section title="Maintenance">
          <div className={gridClass}>
            <StatCard
              label="Machines out of service"
              value={total(maintenance.machinesByStatus, 'BREAKDOWN', 'MAINTENANCE')}
              note={`${total(maintenance.machinesByStatus, 'OPERATIONAL', 'IDLE')} ready`}
            />
            <StatCard
              label="Unfinished work orders"
              value={total(maintenance.workOrdersByStatus, 'OPEN', 'APPROVED', 'IN_PROGRESS')}
              note="Scheduled in this period"
            />
            <StatCard
              label="Unplanned downtime"
              value={`${maintenance.unplannedDowntimeMinutes} min`}
            />
            <StatCard
              label="Planned downtime"
              value={`${maintenance.plannedDowntimeMinutes} min`}
            />
          </div>
          <BarChartCard
            title="Most downtime"
            unit="Minutes within the period"
            data={maintenance.topDowntime}
            category={{ key: 'machineCode', label: 'Machine' }}
            series={[{ key: 'minutes', label: 'Minutes' }]}
          />
        </Section>
      )}
      {procurement && (
        <Section title="Procurement">
          <div className={gridClass}>
            <StatCard
              label="Committed orders"
              value={rupiah(procurement.committedValue)}
              note="Approved orders dated in this period"
            />
            <StatCard label="Awaiting receipt" value={procurement.awaitingReceipt} />
            <StatCard
              label="Orders awaiting approval"
              value={total(procurement.ordersByStatus, 'PENDING_APPROVAL')}
            />
            <StatCard
              label="Requisitions awaiting approval"
              value={total(procurement.requisitionsByStatus, 'PENDING_APPROVAL')}
            />
          </div>
        </Section>
      )}
      {employees && (
        <Section title="Employees">
          <div className={gridClass}>
            <StatCard label="Active employees" value={employees.activeEmployees} />
            <StatCard label="Assigned to a shift today" value={employees.assignedToday} />
          </div>
        </Section>
      )}
    </>
  );
}

function RecentActivity() {
  const activity = useQuery({
    queryKey: queryKeys.list('dashboard', 'recent', {}),
    queryFn: () => apiRequest<Activity[]>({ url: '/dashboard/recent-activities' }),
  });
  if (!activity.data?.length) return null;
  return (
    <Section title="Recent activity">
      <Card>
        <ul className="space-y-1 text-sm">
          {activity.data.map((row) => (
            <li key={row.id}>
              <span className="text-muted">{moment(row.createdAt)}</span> ·{' '}
              {humanize(row.module.toUpperCase())}: {humanize(row.action)}{' '}
              {row.entityType.replaceAll('_', ' ')}
            </li>
          ))}
        </ul>
      </Card>
    </Section>
  );
}

export function Component() {
  const { filters, params } = usePeriodParams();
  const dashboard = useQuery({
    queryKey: queryKeys.list('dashboard', 'summary', params),
    queryFn: () => apiRequest<Dashboard>({ url: '/dashboard/summary', params }),
    placeholderData: keepPreviousData,
    refetchOnMount: 'always',
  });
  const data = dashboard.data;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Dates are in Asia/Jakarta. Money is in Indonesian rupiah."
      />
      <PeriodFilter filters={filters} period={data?.period} withLine />
      {dashboard.isError ? (
        <ErrorState
          description={toApiError(dashboard.error).message}
          onRetry={() => void dashboard.refetch()}
        />
      ) : !data ? (
        <LoadingState label="Loading dashboard" />
      ) : Object.keys(data.sections).length === 0 ? (
        <EmptyState title="Nothing to show" description="Your role has no operational data." />
      ) : (
        <Content sections={data.sections} />
      )}
      <RecentActivity />
    </>
  );
}
