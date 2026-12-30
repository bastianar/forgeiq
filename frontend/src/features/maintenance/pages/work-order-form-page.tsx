import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { FormError } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, SelectField, TextareaField } from '@/components/ui/field';
import { humanize } from '@/features/inventory/inventory';
import {
  MACHINE_LOOKUP,
  MAINTENANCE_TYPES,
  type WorkOrder,
} from '@/features/maintenance/maintenance';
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
    title: '',
    description: '',
    maintenanceType: 'CORRECTIVE',
    scheduledDate: '',
  });
  const set = (name: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues({ ...values, [name]: event.target.value });
  const missing = (value: string, message: string) =>
    submitted && !value.trim() ? message : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!values.machineId || !values.title.trim() || !values.description.trim()) return;
    const created = await save<WorkOrder>('POST', '/maintenance/work-orders', {
      ...values,
      scheduledDate: values.scheduledDate || null,
    });
    if (created) void navigate(`/maintenance/work-orders/${created.id}`);
  }

  return (
    <>
      <PageHeader title="New work order" description="It stays open until someone approves it." />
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
          <Field
            label="Title"
            required
            maxLength={160}
            value={values.title}
            error={missing(values.title, 'Enter a title')}
            onChange={set('title')}
          />
          <TextareaField
            label="Description"
            required
            maxLength={2000}
            value={values.description}
            error={missing(values.description, 'Describe the work')}
            onChange={set('description')}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label="Type"
              value={values.maintenanceType}
              onChange={set('maintenanceType')}
            >
              {MAINTENANCE_TYPES.map((value) => (
                <option key={value} value={value}>
                  {humanize(value)}
                </option>
              ))}
            </SelectField>
            <Field
              label="Scheduled date"
              type="date"
              value={values.scheduledDate}
              onChange={set('scheduledDate')}
            />
          </div>
          <FormError error={failure ?? machines.error} />
          <Button type="submit" disabled={busy}>
            Create work order
          </Button>
        </form>
      </Card>
    </>
  );
}
