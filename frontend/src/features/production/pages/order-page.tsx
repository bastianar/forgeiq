import { Link, useParams } from 'react-router';
import { DataTable } from '@/components/data-display/data-table';
import {
  Actions,
  Badge,
  Details,
  linkClass,
  Pending,
  RecordLink,
  useRecord,
  type Action,
} from '@/components/data-display/record';
import { PageHeader } from '@/components/layout/page-header';
import { dateTime, humanize, quantity } from '@/features/inventory/inventory';
import { AllocationForm, ConsumptionForm, OutputForm } from '@/features/production/order-forms';
import { day, scheduleLabel, type Order } from '@/features/production/production';
import { useCurrentUser } from '@/stores/auth-store';

const heading = 'mt-6 mb-2 text-lg font-semibold';

export function Component() {
  const { id } = useParams();
  const user = useCurrentUser();
  const record = useRecord<Order>('/production/orders', id);
  const data = record.data;
  if (!data) return <Pending query={record} />;

  const has = (permission: string) => Boolean(user?.permissions.includes(permission));
  const url = (action: string) => `/production/orders/${data.id}/${action}`;
  const { status } = data;
  const produced = data.results.reduce((sum, r) => sum + Number(r.producedQuantity), 0);

  const actions: Action[] = [];
  if (status === 'DRAFT' && has('production.plan')) {
    actions.push({
      label: 'Plan',
      url: url('plan'),
      confirm: 'Reserves the material and fixes the schedule allocation.',
    });
  }
  if (status === 'PLANNED' && has('production.start')) {
    actions.push({ label: 'Start', url: url('start'), confirm: 'Production begins now.' });
  }
  if (status === 'IN_PROGRESS' && has('production.complete')) {
    actions.push({
      label: 'Complete',
      url: url('complete'),
      confirm:
        'Unused reserved material is released and no more output or consumption can be recorded. Output still needs quality control.',
    });
  }
  if ((status === 'DRAFT' || status === 'PLANNED') && has('production.cancel')) {
    actions.push({
      label: 'Cancel order',
      url: url('cancel'),
      confirm: 'Reserved material is released. This cannot be undone.',
    });
  }

  return (
    <>
      <PageHeader title={data.orderNumber} description="Production order" />
      <Details
        rows={[
          ['Status', <Badge key="status" status={status} />],
          ['Priority', humanize(data.priority)],
          ['Product', `${data.product.sku} · ${data.product.name}`],
          ['BOM', `Version ${data.bom.version}`],
          ['Line', `${data.productionLine.lineCode} · ${data.productionLine.name}`],
          ['Output warehouse', data.outputWarehouse.warehouseCode],
          ['Produced / target', `${quantity(String(produced))} / ${quantity(data.targetQuantity)}`],
          ['Planned', `${day(data.plannedStartDate)} to ${day(data.plannedEndDate)}`],
          ['Started', data.actualStartAt ? dateTime(data.actualStartAt) : '—'],
          ['Finished', data.actualEndAt ? dateTime(data.actualEndAt) : '—'],
          ['Created by', data.createdBy.fullName],
        ]}
      />
      <Actions actions={actions}>
        {status === 'DRAFT' && has('production.update') && (
          <Link to="edit" relative="path" className={linkClass}>
            Edit
          </Link>
        )}
      </Actions>

      <h2 className={heading}>Materials</h2>
      <DataTable
        caption="Material requirements"
        rows={data.requirements}
        rowKey={(row) => row.material.id}
        columns={[
          {
            header: 'Material',
            cell: (row) => `${row.material.materialCode} · ${row.material.name}`,
          },
          { header: 'Needed', cell: (row) => `${quantity(row.required)} ${row.material.unit}` },
          {
            header: 'Reserved',
            cell: (row) =>
              quantity(
                String(
                  data.reservations
                    .filter((r) => r.item.materialId === row.material.id)
                    .reduce(
                      (sum, r) =>
                        sum +
                        Number(r.reservedQuantity) -
                        Number(r.consumedQuantity) -
                        Number(r.releasedQuantity),
                      0,
                    )
                    .toFixed(4),
                ),
              ),
          },
          {
            header: 'Used',
            cell: (row) =>
              quantity(
                String(
                  data.consumptions
                    .filter((c) => c.material.id === row.material.id)
                    .reduce((sum, c) => sum + Number(c.quantityConsumed), 0)
                    .toFixed(4),
                ),
              ),
          },
          { header: 'Free in stock', cell: (row) => quantity(row.available) },
        ]}
      />

      <h2 className={heading}>Schedule allocation</h2>
      {(status === 'DRAFT' || status === 'PLANNED') && has('production.plan') ? (
        // Waits for fresh data, and remounts when the stored allocation changes,
        // so saving never writes back stale rows.
        record.isFetchedAfterMount ? (
          <AllocationForm
            key={JSON.stringify([
              data.id,
              data.targetQuantity,
              data.allocations.map((a) => [a.productionLineScheduleId, a.plannedQuantity]),
            ])}
            order={data}
          />
        ) : (
          <Pending query={record} />
        )
      ) : data.allocations.length === 0 ? (
        <p className="text-sm text-muted">No schedule is allocated.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {data.allocations.map((a) => (
            <li key={a.productionLineScheduleId}>
              <RecordLink to={`/production/schedules/${a.productionLineScheduleId}`}>
                {scheduleLabel(a.schedule)}
              </RecordLink>{' '}
              — {quantity(a.plannedQuantity)} {data.product.unit}
            </li>
          ))}
        </ul>
      )}

      {status === 'IN_PROGRESS' && has('production.update') && (
        <>
          <h2 className={heading}>Record output</h2>
          <OutputForm order={data} />
          <h2 className={heading}>Record material consumption</h2>
          <ConsumptionForm order={data} />
        </>
      )}

      {data.results.length > 0 && (
        <>
          <h2 className={heading}>Output</h2>
          <DataTable
            caption="Production results"
            rows={data.results}
            rowKey={(row) => row.id}
            columns={[
              { header: 'Date', cell: (row) => day(row.productionDate) },
              {
                header: 'Batch',
                cell: (row) => (
                  <RecordLink to={`/production/batches/${row.batch.id}`}>
                    {row.batch.batchNumber}
                  </RecordLink>
                ),
              },
              { header: 'Quantity', cell: (row) => quantity(row.producedQuantity) },
              { header: 'Notes', cell: (row) => row.notes ?? '—' },
            ]}
          />
        </>
      )}
      {data.consumptions.length > 0 && (
        <>
          <h2 className={heading}>Consumption</h2>
          <DataTable
            caption="Material consumption"
            rows={data.consumptions}
            rowKey={(row) => row.id}
            columns={[
              { header: 'Recorded', cell: (row) => dateTime(row.createdAt) },
              { header: 'Material', cell: (row) => row.material.name },
              {
                header: 'Quantity',
                cell: (row) => `${quantity(row.quantityConsumed)} ${row.material.unit}`,
              },
            ]}
          />
        </>
      )}
    </>
  );
}
