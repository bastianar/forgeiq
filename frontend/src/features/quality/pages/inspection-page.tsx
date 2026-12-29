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
import { humanize, quantity } from '@/features/inventory/inventory';
import { day } from '@/features/production/production';
import { ActionControls } from '@/features/quality/action-controls';
import { CorrectiveActionForm, ReworkForm } from '@/features/quality/inspection-forms';
import type { Inspection } from '@/features/quality/quality';
import { useCan } from '@/stores/auth-store';

const heading = 'mt-6 mb-2 text-lg font-semibold';

export function Component() {
  const { id } = useParams();
  const canInspect = useCan('quality.inspect');
  const canManage = useCan('quality.manage');
  const record = useRecord<Inspection>('/quality/inspections', id);
  const data = record.data;
  if (!data) return <Pending query={record} />;

  const pending = data.status === 'PENDING';
  const actions: Action[] =
    pending && canInspect
      ? [
          {
            label: 'Submit inspection',
            url: `/quality/inspections/${data.id}/submit`,
            data: { expectedUpdatedAt: data.updatedAt },
            confirm:
              'Passed units become available stock, failed units are quarantined. A submitted inspection cannot be changed.',
          },
        ]
      : [];

  return (
    <>
      <PageHeader title={data.inspectionNumber} description="Quality inspection" />
      <Details
        rows={[
          ['Status', <Badge key="status" status={data.status} />],
          ['Batch', data.batch.batchNumber],
          ['Product', `${data.batch.product.sku} · ${data.batch.product.name}`],
          ['Production order', data.productionOrder.orderNumber],
          ['Inspector', data.inspector.fullName],
          ['Date', day(data.inspectionDate)],
          ['Inspected', quantity(data.inspectedQuantity)],
          ['Passed', quantity(data.passedQuantity)],
          ['Failed', quantity(data.failedQuantity)],
          ['Rework', quantity(data.reworkQuantity)],
          [
            'Reinspection of',
            data.reinspectionOf ? (
              <RecordLink key="prior" to={`/quality/inspections/${data.reinspectionOf.id}`}>
                {data.reinspectionOf.inspectionNumber}
              </RecordLink>
            ) : (
              '—'
            ),
          ],
          ['Notes', data.notes ?? '—'],
        ]}
      />
      {pending && (
        <p className="mt-3 text-sm text-muted">
          Up to {quantity(data.inspectable)} units can be decided by this inspection.
        </p>
      )}
      <Actions actions={actions}>
        {pending && canInspect && (
          <Link to="edit" relative="path" className={linkClass}>
            Edit
          </Link>
        )}
      </Actions>

      {canInspect && Number(data.reworkRemaining) > 0 && (
        <>
          <h2 className={heading}>Rework</h2>
          <ReworkForm key={data.id} inspection={data} />
        </>
      )}
      {Number(data.awaitingReinspection) > 0 && (
        <p className="mt-4 text-sm">
          {quantity(data.awaitingReinspection)} repaired units are in QC hold.{' '}
          {canInspect && (
            <RecordLink to={`/quality/inspections/new?reinspect=${data.id}`}>Reinspect</RecordLink>
          )}
        </p>
      )}
      {data.reinspections.length > 0 && (
        <>
          <h2 className={heading}>Reinspections</h2>
          <ul className="space-y-1 text-sm">
            {data.reinspections.map((again) => (
              <li key={again.id} className="flex items-center gap-2">
                <RecordLink to={`/quality/inspections/${again.id}`}>
                  {again.inspectionNumber}
                </RecordLink>
                <Badge status={again.status} />
                {quantity(again.inspectedQuantity)}
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 className={heading}>Defects</h2>
      {data.defects.length === 0 ? (
        <p className="text-sm text-muted">No defects recorded.</p>
      ) : (
        <DataTable
          caption="Defects"
          rows={data.defects}
          rowKey={(row) => row.id}
          columns={[
            { header: 'Category', cell: (row) => row.category.name },
            { header: 'Severity', cell: (row) => humanize(row.category.severity) },
            { header: 'Occurrences', cell: (row) => quantity(row.quantity) },
            { header: 'Description', cell: (row) => row.description ?? '—' },
          ]}
        />
      )}

      {!pending && (
        <>
          <h2 className={heading}>Corrective actions</h2>
          {data.correctiveActions.length === 0 ? (
            <p className="mb-3 text-sm text-muted">No corrective actions.</p>
          ) : (
            <ul className="mb-3 space-y-3 text-sm">
              {data.correctiveActions.map((action) => (
                <li key={action.id} className="space-y-1">
                  <p>
                    <Badge status={action.status} /> {action.description} —{' '}
                    {action.assignedTo.fullName}
                    {action.dueDate && `, due ${day(action.dueDate)}`}
                  </p>
                  {canManage && <ActionControls action={action} />}
                </li>
              ))}
            </ul>
          )}
          {canManage && <CorrectiveActionForm key={data.id} inspectionId={data.id} />}
        </>
      )}
    </>
  );
}
