import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { DataTable } from '@/components/data-display/data-table';
import {
  Actions,
  Badge,
  Details,
  Pending,
  RecordLink,
  useRecord,
  type Action,
} from '@/components/data-display/record';
import { FormError } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/field';
import { humanize } from '@/features/inventory/inventory';
import { downtimeColumns } from '@/features/maintenance/downtime-table';
import {
  moment,
  TECHNICIANS,
  type Downtime,
  type WorkOrder,
} from '@/features/maintenance/maintenance';
import { useSave } from '@/features/maintenance/use-save';
import { useLookup, withCurrent } from '@/features/master-data/services/api';
import { day } from '@/features/production/production';
import { useCan } from '@/stores/auth-store';

function AssignForm({ order }: { order: WorkOrder }) {
  const technicians = useLookup(TECHNICIANS);
  const { save, failure, busy } = useSave();
  const [chosen, setChosen] = useState(order.assignedTo?.id ?? '');
  const options = withCurrent(
    technicians.data ?? [],
    order.assignedTo ? { value: order.assignedTo.id, label: order.assignedTo.fullName } : undefined,
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!chosen) return;
    void save('PATCH', `/maintenance/work-orders/${order.id}`, { assignedToId: chosen });
  }

  return (
    <form onSubmit={submit} className="my-4 flex max-w-md flex-wrap items-end gap-2">
      <div className="min-w-60 flex-1">
        <SelectField
          label="Technician"
          value={chosen}
          onChange={(event) => setChosen(event.target.value)}
        >
          <option value="">Choose…</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
      </div>
      <Button type="submit" variant="outline" disabled={busy || !chosen}>
        Assign
      </Button>
      <FormError error={failure ?? technicians.error} />
    </form>
  );
}

function actionsFor(order: WorkOrder): Action[] {
  const url = `/maintenance/work-orders/${order.id}`;
  const change = (label: string, status: string, confirm: string): Action => ({
    label,
    url,
    method: 'PATCH',
    data: { status },
    confirm,
  });
  return [
    ...(order.status === 'OPEN'
      ? [change('Approve', 'APPROVED', 'The description and type are fixed after approval.')]
      : []),
    ...(order.status === 'APPROVED'
      ? [{ label: 'Start work', url: `${url}/start`, confirm: 'The work begins now.' }]
      : []),
    ...(order.status === 'IN_PROGRESS'
      ? [
          {
            label: 'Complete work',
            url: `${url}/complete`,
            confirm: 'Downtime stays open until the machine is verified ready.',
          },
        ]
      : []),
    ...(order.status === 'OPEN' || order.status === 'APPROVED'
      ? [change('Cancel work order', 'CANCELLED', 'A cancelled work order cannot be reopened.')]
      : []),
  ];
}

export function Component() {
  const { id } = useParams();
  const canManage = useCan('maintenance.manage');
  const order = useRecord<WorkOrder & { downtime: Downtime[] }>('/maintenance/work-orders', id);
  const data = order.data;
  if (!data) return <Pending query={order} />;
  const open = ['OPEN', 'APPROVED', 'IN_PROGRESS'].includes(data.status);

  return (
    <>
      <PageHeader title={data.workOrderNumber} description={data.title} />
      <Details
        rows={[
          ['Status', <Badge key="status" status={data.status} />],
          [
            'Machine',
            <RecordLink key="machine" to={`/maintenance/status/${data.machine.id}`}>
              {data.machine.machineCode} · {data.machine.name}
            </RecordLink>,
          ],
          ['Type', humanize(data.maintenanceType)],
          ['Description', data.description],
          ['Scheduled', data.scheduledDate ? day(data.scheduledDate) : '—'],
          ['Technician', data.assignedTo?.fullName ?? '—'],
          [
            'Approved',
            data.approvedAt
              ? `${moment(data.approvedAt)} · ${data.approvedBy?.fullName ?? '—'}`
              : '—',
          ],
          ['Started', moment(data.startedAt)],
          ['Completed', moment(data.completedAt)],
        ]}
      />
      {canManage && open && <AssignForm key={data.id} order={data} />}
      {canManage && <Actions key={data.id + data.status} actions={actionsFor(data)} />}
      <h2 className="mt-6 mb-2 text-lg font-semibold">Downtime</h2>
      {data.downtime.length === 0 ? (
        <p className="text-sm text-muted">No downtime is linked to this work order.</p>
      ) : (
        <DataTable<Downtime>
          caption="Downtime of this work order"
          rows={data.downtime}
          rowKey={(row) => row.id}
          columns={downtimeColumns.filter((column) => column.header !== 'Work order')}
        />
      )}
    </>
  );
}
