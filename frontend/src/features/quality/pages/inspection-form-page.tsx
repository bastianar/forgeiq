import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { Pending, useRecord } from '@/components/data-display/record';
import { FormError } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, SelectField, TextareaField } from '@/components/ui/field';
import { parseQuantity, quantity } from '@/features/inventory/inventory';
import { useLookup, withCurrent } from '@/features/master-data/services/api';
import type { Batch } from '@/features/production/production';
import { DEFECT_CATEGORIES, type Inspection } from '@/features/quality/quality';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

interface Props {
  record: Inspection | undefined;
  batch: { id: string; batchNumber: string };
  /** The inspection whose repaired units are being checked again. */
  reinspectionOf: { id: string; inspectionNumber: string } | null;
}

const PARTS = [
  ['passedQuantity', 'Passed'],
  ['failedQuantity', 'Failed'],
  ['reworkQuantity', 'Rework'],
] as const;

/** An empty field counts as zero. */
const read = (value: string) => (value.trim() ? parseQuantity(value) : '0');

function Form({ record, batch, reinspectionOf }: Props) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const categories = useLookup(DEFECT_CATEGORIES);
  const [values, setValues] = useState({
    passedQuantity: record ? quantity(record.passedQuantity) : '',
    failedQuantity: record ? quantity(record.failedQuantity) : '',
    reworkQuantity: record ? quantity(record.reworkQuantity) : '',
  });
  const [notes, setNotes] = useState(record?.notes ?? '');
  const [defects, setDefects] = useState(() =>
    (record?.defects ?? []).map((d) => ({
      key: d.id,
      categoryId: d.defectCategoryId,
      quantity: quantity(d.quantity),
      description: d.description ?? '',
    })),
  );
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const parts = PARTS.map(([name]) => read(values[name]));
  // Four decimals are exact enough in cents of a ten-thousandth.
  const total =
    parts.reduce((sum, part) => sum + Math.round(Number(part ?? 0) * 10_000), 0) / 10_000;
  const defectError = (value: string) =>
    Number(parseQuantity(value) ?? 0) > 0 ? undefined : 'Enter a quantity above zero';

  async function save(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (parts.some((part) => part === null) || total <= 0) return;
    if (defects.some((d) => !d.categoryId || defectError(d.quantity))) return;
    setBusy(true);
    setFailure(null);
    const [passed, failed, rework] = parts as string[];
    try {
      const saved = await apiRequest<Inspection>({
        method: record ? 'PATCH' : 'POST',
        url: record ? `/quality/inspections/${record.id}` : '/quality/inspections',
        data: {
          ...(!record && {
            batchId: batch.id,
            ...(reinspectionOf && { reinspectionOfId: reinspectionOf.id }),
          }),
          inspectedQuantity: String(total),
          passedQuantity: passed,
          failedQuantity: failed,
          reworkQuantity: rework,
          notes: notes.trim() || null,
          defects: defects.map((d) => ({
            defectCategoryId: d.categoryId,
            quantity: parseQuantity(d.quantity),
            description: d.description.trim() || null,
          })),
        },
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('quality') });
      await navigate(`/quality/inspections/${saved.id}`);
    } catch (error) {
      setFailure(error);
      setBusy(false);
    }
  }

  const change = (key: string, patch: Partial<(typeof defects)[number]>) =>
    setDefects((all) => all.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  return (
    <Card className="max-w-3xl">
      <form noValidate onSubmit={(event) => void save(event)} className="space-y-4">
        <p className="text-sm">
          Batch {batch.batchNumber}
          {reinspectionOf && ` · reinspection of ${reinspectionOf.inspectionNumber}`}
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {PARTS.map(([name, label]) => (
            <Field
              key={name}
              label={label}
              inputMode="decimal"
              autoComplete="off"
              value={values[name]}
              error={
                submitted && read(values[name]) === null ? 'Use a comma for decimals' : undefined
              }
              onChange={(event) => setValues({ ...values, [name]: event.target.value })}
            />
          ))}
        </div>
        <p className="text-sm" aria-live="polite">
          Inspected: <strong>{quantity(String(total))}</strong>
        </p>
        {submitted && total <= 0 && (
          <p className="text-sm text-danger">Enter at least one quantity above zero.</p>
        )}

        <h2 className="text-lg font-semibold">Defects</h2>
        {defects.map((defect, index) => (
          <fieldset key={defect.key} className="grid gap-3 sm:grid-cols-[1fr_8rem_1fr_auto]">
            <legend className="sr-only">Defect {index + 1}</legend>
            <SelectField
              label="Category"
              required
              value={defect.categoryId}
              error={submitted && !defect.categoryId ? 'Choose a category' : undefined}
              onChange={(event) => change(defect.key, { categoryId: event.target.value })}
            >
              <option value="">Choose…</option>
              {withCurrent(
                categories.data ?? [],
                record?.defects
                  .filter((d) => d.defectCategoryId === defect.categoryId)
                  .map((d) => ({ value: d.defectCategoryId, label: d.category.name }))[0],
              ).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectField>
            <Field
              label="Occurrences"
              required
              inputMode="decimal"
              autoComplete="off"
              value={defect.quantity}
              error={submitted ? defectError(defect.quantity) : undefined}
              onChange={(event) => change(defect.key, { quantity: event.target.value })}
            />
            <Field
              label="Description"
              maxLength={1000}
              value={defect.description}
              onChange={(event) => change(defect.key, { description: event.target.value })}
            />
            <Button
              variant="ghost"
              className="self-end"
              aria-label={`Remove defect ${index + 1}`}
              onClick={() => setDefects((all) => all.filter((d) => d.key !== defect.key))}
            >
              Remove
            </Button>
          </fieldset>
        ))}
        <Button
          variant="outline"
          onClick={() =>
            setDefects((all) => [
              ...all,
              { key: crypto.randomUUID(), categoryId: '', quantity: '', description: '' },
            ])
          }
        >
          Add defect
        </Button>
        <TextareaField
          label="Notes"
          maxLength={1000}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
        <FormError error={failure ?? categories.error} />
        <Button type="submit" disabled={busy}>
          Save draft
        </Button>
      </form>
    </Card>
  );
}

export function Component() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const priorId = params.get('reinspect') ?? undefined;
  const record = useRecord<Inspection>('/quality/inspections', id);
  const prior = useRecord<Inspection>('/quality/inspections', id ? undefined : priorId);
  const batch = useRecord<Batch>(
    '/production/batches',
    id || priorId ? undefined : (params.get('batch') ?? undefined),
  );

  let content;
  if (id) {
    content =
      record.data && record.isFetchedAfterMount ? (
        <Form
          record={record.data}
          batch={record.data.batch}
          reinspectionOf={record.data.reinspectionOf}
        />
      ) : (
        <Pending query={record} />
      );
  } else if (priorId) {
    content = prior.data ? (
      <Form record={undefined} batch={prior.data.batch} reinspectionOf={prior.data} />
    ) : (
      <Pending query={prior} />
    );
  } else if (params.get('batch')) {
    content = batch.data ? (
      <Form record={undefined} batch={batch.data} reinspectionOf={null} />
    ) : (
      <Pending query={batch} />
    );
  } else {
    content = <p className="text-sm">Choose a batch on the Batch dispositions page first.</p>;
  }

  return (
    <>
      <PageHeader
        title={id ? 'Edit inspection' : 'New inspection'}
        description="Saved as a draft. Stock moves only when you submit it."
      />
      {content}
    </>
  );
}
