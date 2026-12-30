import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { FormError } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, SelectField, TextareaField } from '@/components/ui/field';
import { MACHINE_LOOKUP, type WorkOrder } from '@/features/maintenance/maintenance';
import { useSave } from '@/features/maintenance/use-save';
import { useLookup } from '@/features/master-data/services/api';

export function Component() {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const machines = useLookup(MACHINE_LOOKUP);
  const { save, failure, busy } = useSave();
  const [submitted, setSubmitted] = useState(false);
  const [values, setValues] = useState({
    machineId: search.get('machineId') ?? '',
    workOrderId: '',
    startTime: '',
    downtimeType: 'UNPLANNED',
    machineStatus: 'BREAKDOWN',
    isLineStopping: 'true',
    reason: '',
  });
  const set = (name: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues({
      ...values,
      [name]: event.target.value,
      // A work order belongs to one machine.
      ...(name === 'machineId' && { workOrderId: '' }),
    });
  const orders = useLookup(
    values.machineId
      ? {
          path: '/maintenance/work-orders',
          params: { machineId: values.machineId },
          label: (r) =>
            `${String(r.workOrderNumber)} · ${String(r.title)} (${String(r.status).toLowerCase()})`,
        }
      : undefined,
  );
  const missing = (value: string, message: string) =>
    submitted && !value.trim() ? message : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!values.machineId || !values.startTime || !values.reason.trim()) return;
    const created = await save<WorkOrder>('POST', '/maintenance/downtime', {
      ...values,
      workOrderId: values.workOrderId || null,
      // The field holds plant time (WIB).
      startTime: `${values.startTime}:00+07:00`,
      isLineStopping: values.isLineStopping === 'true',
    });
    if (created) void navigate(`/maintenance/status/${values.machineId}`);
  }

  return (
    <>
      <PageHeader
        title="Record downtime"
        description="The machine goes out of service until it passes a readiness verification."
      />
      <Card className="max-w-2xl">
        <form noValidate onSubmit={(event) => void submit(event)} className="space-y-3">
          <SelectField
            label="Machine"
            required
            value={values.machineId}
            error={missing(values.machineId, 'Choose a machine')}
            onChange={set('machineId')}
          >
            <option value="">Choose…</option>
            {(machines.data ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Work order"
            value={values.workOrderId}
            hint="Optional. Finished work orders are refused."
            onChange={set('workOrderId')}
          >
            <option value="">None</option>
            {(orders.data ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Started (WIB)"
              type="datetime-local"
              required
              value={values.startTime}
              error={missing(values.startTime, 'Enter when it started')}
              onChange={set('startTime')}
            />
            <SelectField
              label="Machine status"
              value={values.machineStatus}
              onChange={set('machineStatus')}
            >
              <option value="BREAKDOWN">Breakdown</option>
              <option value="MAINTENANCE">Maintenance</option>
            </SelectField>
            <SelectField label="Type" value={values.downtimeType} onChange={set('downtimeType')}>
              <option value="UNPLANNED">Unplanned</option>
              <option value="PLANNED">Planned</option>
            </SelectField>
            <SelectField
              label="Stops the line"
              value={values.isLineStopping}
              onChange={set('isLineStopping')}
            >
              <option value="true">Yes</option>
              <option value="false">No</option>
            </SelectField>
          </div>
          <TextareaField
            label="Reason"
            required
            maxLength={1000}
            value={values.reason}
            error={missing(values.reason, 'Enter a reason')}
            onChange={set('reason')}
          />
          <FormError error={failure ?? machines.error ?? orders.error} />
          <Button type="submit" disabled={busy}>
            Record downtime
          </Button>
        </form>
      </Card>
    </>
  );
}
