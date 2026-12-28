import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { FormError } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, SelectField, TextareaField } from '@/components/ui/field';
import { parseQuantity, quantity } from '@/features/inventory/inventory';
import { useLookup, withCurrent } from '@/features/master-data/services/api';
import {
  materialLabel,
  PROCUREMENT_LOOKUPS,
  type Requisition,
} from '@/features/procurement/procurement';
import { Pending, useRecord } from '@/components/data-display/record';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

interface Line {
  key: string;
  materialId: string;
  quantity: string;
  /** Not edited here, but saving must not erase it. */
  notes: string | null;
}

const emptyLine = (): Line => ({
  key: crypto.randomUUID(),
  materialId: '',
  quantity: '',
  notes: null,
});

function Form({ record }: { record: Requisition | undefined }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const materials = useLookup(PROCUREMENT_LOOKUPS.materials);
  const [lines, setLines] = useState<Line[]>(() =>
    record
      ? record.items.map((item) => ({
          key: item.id,
          materialId: item.materialId,
          quantity: quantity(item.requestedQuantity),
          notes: item.notes,
        }))
      : [emptyLine()],
  );
  const [notes, setNotes] = useState(record?.notes ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const change = (key: string, patch: Partial<Line>) =>
    setLines((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const quantityError = (value: string) =>
    Number(parseQuantity(value) ?? 0) > 0
      ? undefined
      : 'Enter a quantity above zero, comma for decimals';

  async function save(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (lines.some((line) => !line.materialId || quantityError(line.quantity))) return;
    setBusy(true);
    setFailure(null);
    try {
      const saved = await apiRequest<Requisition>({
        method: record ? 'PATCH' : 'POST',
        url: record ? `/procurement/requisitions/${record.id}` : '/procurement/requisitions',
        data: {
          notes: notes.trim() || null,
          items: lines.map((line) => ({
            materialId: line.materialId,
            requestedQuantity: parseQuantity(line.quantity),
            notes: line.notes,
          })),
        },
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('procurement') });
      await navigate(`/procurement/requisitions/${saved.id}`);
    } catch (error) {
      setFailure(error);
      setBusy(false);
    }
  }

  return (
    <Card className="max-w-2xl">
      <form noValidate onSubmit={(event) => void save(event)} className="space-y-4">
        {lines.map((line, index) => {
          const current = record?.items.find((item) => item.materialId === line.materialId);
          const options = withCurrent(
            materials.data ?? [],
            current && { value: current.materialId, label: materialLabel(current.material) },
          );
          return (
            <fieldset key={line.key} className="grid gap-3 sm:grid-cols-[1fr_10rem_auto]">
              <legend className="sr-only">Line {index + 1}</legend>
              <SelectField
                label="Material"
                required
                value={line.materialId}
                error={submitted && !line.materialId ? 'Choose a material' : undefined}
                onChange={(event) => change(line.key, { materialId: event.target.value })}
              >
                <option value="">Choose…</option>
                {options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectField>
              <Field
                label="Quantity"
                required
                inputMode="decimal"
                autoComplete="off"
                value={line.quantity}
                error={submitted ? quantityError(line.quantity) : undefined}
                onChange={(event) => change(line.key, { quantity: event.target.value })}
              />
              <Button
                variant="ghost"
                className="self-end"
                aria-label={`Remove line ${index + 1}`}
                disabled={lines.length === 1}
                onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))}
              >
                Remove
              </Button>
            </fieldset>
          );
        })}
        <Button variant="outline" onClick={() => setLines((all) => [...all, emptyLine()])}>
          Add material
        </Button>
        <TextareaField
          label="Notes"
          maxLength={500}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
        <FormError error={failure ?? materials.error} />
        <Button type="submit" disabled={busy}>
          Save draft
        </Button>
      </form>
    </Card>
  );
}

export function Component() {
  const { id } = useParams();
  const record = useRecord<Requisition>('/procurement/requisitions', id);
  return (
    <>
      <PageHeader
        title={id ? 'Edit requisition' : 'New requisition'}
        description="Saved as a draft. Submit it from the next screen."
      />
      {id && !(record.data && record.isFetchedAfterMount) ? (
        <Pending query={record} />
      ) : (
        <Form record={record.data} />
      )}
    </>
  );
}
