import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { DataTable, type Column } from '@/components/data-display/data-table';
import {
  Badge,
  Details,
  linkClass,
  Pending,
  RecordLink,
  useRecord,
} from '@/components/data-display/record';
import { FormError, SuccessMessage } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SelectField, TextareaField } from '@/components/ui/field';
import { humanize } from '@/features/inventory/inventory';
import { downtimeColumns } from '@/features/maintenance/downtime-table';
import {
  moment,
  type Downtime,
  type Machine,
  type Verification,
  type WorkOrder,
} from '@/features/maintenance/maintenance';
import { useSave } from '@/features/maintenance/use-save';
import { fetchPage } from '@/features/master-data/services/api';
import { queryKeys } from '@/lib/query-keys';
import { useCan } from '@/stores/auth-store';

function VerifyForm({ machineId, onSaved }: { machineId: string; onSaved: (ok: boolean) => void }) {
  const { save, failure, busy } = useSave();
  const [values, setValues] = useState({ result: 'PASSED', resultingStatus: 'IDLE', notes: '' });
  const passed = values.result === 'PASSED';

  async function submit(event: FormEvent) {
    event.preventDefault();
    onSaved(false);
    const done = await save('POST', `/maintenance/machines/${machineId}/verify-readiness`, {
      result: values.result,
      notes: values.notes.trim() || null,
      ...(passed && { resultingStatus: values.resultingStatus }),
    });
    // A pass removes this form, so the page shows the confirmation.
    if (done) onSaved(true);
  }

  return (
    <Card className="max-w-2xl">
      <form onSubmit={(event) => void submit(event)} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Result"
            value={values.result}
            onChange={(event) => setValues({ ...values, result: event.target.value })}
          >
            <option value="PASSED">Passed</option>
            <option value="FAILED">Failed</option>
          </SelectField>
          {passed && (
            <SelectField
              label="Return as"
              value={values.resultingStatus}
              onChange={(event) => setValues({ ...values, resultingStatus: event.target.value })}
            >
              <option value="IDLE">Idle</option>
              <option value="OPERATIONAL">Operational</option>
            </SelectField>
          )}
        </div>
        <TextareaField
          label="Notes"
          maxLength={1000}
          value={values.notes}
          onChange={(event) => setValues({ ...values, notes: event.target.value })}
        />
        <p className="text-sm text-muted">
          A pass ends the open downtime now. A failure is recorded and changes nothing else.
        </p>
        <FormError error={failure} />
        <Button type="submit" disabled={busy}>
          Record verification
        </Button>
      </form>
    </Card>
  );
}

/** The latest records of one machine; the full lists have their own pages. */
function History<T extends { id: string }>({
  title,
  path,
  machineId,
  columns,
}: {
  title: string;
  path: string;
  machineId: string;
  columns: Column<T>[];
}) {
  const params = { machineId, limit: 10 };
  const rows = useQuery({
    queryKey: queryKeys.list('maintenance', path, params),
    queryFn: () => fetchPage<T>(path, params),
    refetchOnMount: 'always',
  });
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      {!rows.data ? (
        <Pending query={rows} />
      ) : rows.data.data.length === 0 ? (
        <p className="text-sm text-muted">Nothing recorded yet.</p>
      ) : (
        <>
          <DataTable<T>
            caption={title}
            rows={rows.data.data}
            rowKey={(row) => row.id}
            columns={columns}
          />
          {rows.data.meta.totalRecords > rows.data.data.length && (
            <p className="mt-1 text-sm text-muted">
              Showing the latest {rows.data.data.length} of {rows.data.meta.totalRecords}.
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function Component() {
  const { id } = useParams();
  const canManage = useCan('maintenance.manage');
  const canCreate = useCan('maintenance.create');
  const machine = useRecord<Machine>('/maintenance/machines', id);
  const [verified, setVerified] = useState<string | null>(null);
  const data = machine.data;
  if (!data) return <Pending query={machine} />;
  const down = data.status === 'MAINTENANCE' || data.status === 'BREAKDOWN';

  return (
    <>
      <PageHeader title={data.machineCode} description={data.name} />
      <Details
        rows={[
          ['Status', <Badge key="status" status={data.status} />],
          ['Line', `${data.productionLine.lineCode} · ${data.productionLine.name}`],
          ['Manufacturer', data.manufacturer ?? '—'],
          ['Installed', data.installationDate ?? '—'],
          ['Active', data.isActive ? 'Yes' : 'No'],
        ]}
      />
      <div className="my-4 flex flex-wrap gap-2">
        {canCreate && data.isActive && (
          <Link to={`/maintenance/work-orders/new?machineId=${data.id}`} className={linkClass}>
            New work order
          </Link>
        )}
        {canManage && data.isActive && (
          <Link to={`/maintenance/downtime/new?machineId=${data.id}`} className={linkClass}>
            Record downtime
          </Link>
        )}
      </div>
      {canManage && down && (
        <section className="mt-6">
          <h2 className="mb-2 text-lg font-semibold">Readiness verification</h2>
          <VerifyForm
            key={data.id}
            machineId={data.id}
            onSaved={(ok) => setVerified(ok ? data.id : null)}
          />
        </section>
      )}
      <SuccessMessage show={verified === data.id}>Verification recorded.</SuccessMessage>
      <History<Downtime>
        title="Downtime"
        path="/maintenance/downtime"
        machineId={data.id}
        columns={downtimeColumns}
      />
      <History<WorkOrder>
        title="Work orders"
        path="/maintenance/work-orders"
        machineId={data.id}
        columns={[
          {
            header: 'Work order',
            cell: (row) => (
              <RecordLink to={`/maintenance/work-orders/${row.id}`}>
                {row.workOrderNumber}
              </RecordLink>
            ),
          },
          { header: 'Title', cell: (row) => row.title },
          { header: 'Type', cell: (row) => humanize(row.maintenanceType) },
          { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        ]}
      />
      <History<Verification>
        title="Verifications"
        path="/maintenance/verifications"
        machineId={data.id}
        columns={[
          { header: 'Verified', cell: (row) => moment(row.verifiedAt) },
          { header: 'Result', cell: (row) => <Badge status={row.result} /> },
          {
            header: 'Returned as',
            cell: (row) => (row.resultingStatus ? humanize(row.resultingStatus) : '—'),
          },
          { header: 'By', cell: (row) => row.verifiedBy.fullName },
          { header: 'Notes', cell: (row) => row.notes ?? '—' },
        ]}
      />
    </>
  );
}
