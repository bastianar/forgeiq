import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { FormError } from '@/components/feedback/form-message';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, SelectField, TextareaField } from '@/components/ui/field';
import { parseQuantity, quantity } from '@/features/inventory/inventory';
import { useLookup } from '@/features/master-data/services/api';
import { ASSIGNEES, type Inspection } from '@/features/quality/quality';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

function useSave() {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  async function save(url: string, data: object): Promise<boolean> {
    setBusy(true);
    setFailure(null);
    try {
      await apiRequest({ method: 'POST', url, data });
      return true;
    } catch (error) {
      setFailure(error);
      return false;
    } finally {
      await Promise.all(
        ['quality', 'inventory'].map((domain) =>
          queryClient.invalidateQueries({ queryKey: queryKeys.all(domain) }),
        ),
      );
      setBusy(false);
    }
  }
  return { save, failure, busy };
}

export function ReworkForm({ inspection }: { inspection: Inspection }) {
  const { save, failure, busy } = useSave();
  // Kept across retries of one entry, renewed when the entry changes.
  const key = useRef(crypto.randomUUID());
  const [amount, setAmount] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const valid = Number(parseQuantity(amount) ?? 0) > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!valid) return;
    const saved = await save(`/quality/inspections/${inspection.id}/complete-rework`, {
      quantity: parseQuantity(amount),
      idempotencyKey: key.current,
    });
    if (saved) {
      key.current = crypto.randomUUID();
      setSubmitted(false);
      setAmount('');
    }
  }

  return (
    <Card className="max-w-md">
      <form noValidate onSubmit={(event) => void submit(event)} className="space-y-3">
        <Field
          label="Quantity repaired"
          required
          inputMode="decimal"
          autoComplete="off"
          hint={`${quantity(inspection.reworkRemaining)} still in rework`}
          value={amount}
          error={submitted && !valid ? 'Enter a quantity above zero' : undefined}
          onChange={(event) => {
            key.current = crypto.randomUUID();
            setAmount(event.target.value);
          }}
        />
        <FormError error={failure} />
        <Button type="submit" disabled={busy}>
          Complete rework
        </Button>
      </form>
    </Card>
  );
}

export function CorrectiveActionForm({ inspectionId }: { inspectionId: string }) {
  const { save, failure, busy } = useSave();
  const assignees = useLookup(ASSIGNEES);
  const empty = { description: '', assignedToId: '', dueDate: '' };
  const [values, setValues] = useState(empty);
  const [submitted, setSubmitted] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!values.description.trim() || !values.assignedToId) return;
    const saved = await save('/quality/corrective-actions', {
      inspectionId,
      description: values.description.trim(),
      assignedToId: values.assignedToId,
      dueDate: values.dueDate || null,
    });
    if (saved) {
      setSubmitted(false);
      setValues(empty);
    }
  }

  return (
    <Card className="max-w-2xl">
      <form noValidate onSubmit={(event) => void submit(event)} className="space-y-3">
        <TextareaField
          label="What has to be done"
          required
          maxLength={1000}
          value={values.description}
          error={submitted && !values.description.trim() ? 'Describe the action' : undefined}
          onChange={(event) => setValues({ ...values, description: event.target.value })}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Assigned to"
            required
            value={values.assignedToId}
            error={submitted && !values.assignedToId ? 'Choose a person' : undefined}
            onChange={(event) => setValues({ ...values, assignedToId: event.target.value })}
          >
            <option value="">Choose…</option>
            {(assignees.data ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <Field
            label="Due date"
            type="date"
            value={values.dueDate}
            onChange={(event) => setValues({ ...values, dueDate: event.target.value })}
          />
        </div>
        <FormError error={failure ?? assignees.error} />
        <Button type="submit" variant="outline" disabled={busy}>
          Add corrective action
        </Button>
      </form>
    </Card>
  );
}
