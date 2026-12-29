import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { FormError } from '@/components/feedback/form-message';
import { RecordLink } from '@/components/data-display/record';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, SelectField } from '@/components/ui/field';
import { parseQuantity, quantity } from '@/features/inventory/inventory';
import { fetchAll } from '@/features/master-data/services/api';
import { scheduleLabel, type Order, type Schedule } from '@/features/production/production';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

const positive = (value: string) => Number(parseQuantity(value) ?? 0) > 0;
const QUANTITY_HINT = 'Enter a quantity above zero, comma for decimals';

/** Sends one change and refreshes everything it can touch. */
function useSave() {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  async function save(method: 'POST' | 'PUT', url: string, data: object): Promise<boolean> {
    setBusy(true);
    setFailure(null);
    try {
      await apiRequest({ method, url, data });
      return true;
    } catch (error) {
      setFailure(error);
      return false;
    } finally {
      await Promise.all(
        ['production', 'inventory'].map((domain) =>
          queryClient.invalidateQueries({ queryKey: queryKeys.all(domain) }),
        ),
      );
      setBusy(false);
    }
  }
  return { save, failure, busy };
}

export function AllocationForm({ order }: { order: Order }) {
  const { save, failure, busy } = useSave();
  const schedules = useQuery({
    queryKey: queryKeys.list('production', 'allocatable', { line: order.productionLineId }),
    queryFn: () =>
      fetchAll<Schedule>('/production/line-schedules', {
        productionLineId: order.productionLineId,
        from: order.plannedStartDate.slice(0, 10),
        to: order.plannedEndDate.slice(0, 10),
      }),
    refetchOnMount: 'always',
  });
  const [rows, setRows] = useState(() =>
    order.allocations.map((a) => ({
      key: a.productionLineScheduleId,
      scheduleId: a.productionLineScheduleId,
      quantity: quantity(a.plannedQuantity),
    })),
  );
  const [submitted, setSubmitted] = useState(false);

  const open = (schedules.data ?? []).filter((s) => s.status !== 'CANCELLED');
  const options = [
    ...open.map((s) => ({
      value: s.id,
      label: `${scheduleLabel(s)}${s.status === 'CONFIRMED' ? '' : ' — not confirmed'}`,
    })),
    // Allocations outside the planned dates stay selectable.
    ...order.allocations
      .filter((a) => !open.some((s) => s.id === a.productionLineScheduleId))
      .map((a) => ({ value: a.productionLineScheduleId, label: scheduleLabel(a.schedule) })),
  ];
  const total = rows.reduce((sum, row) => sum + Number(parseQuantity(row.quantity) ?? 0), 0);

  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (rows.some((row) => !row.scheduleId || !positive(row.quantity))) return;
    void save('PUT', `/production/orders/${order.id}/schedule-allocations`, {
      allocations: rows.map((row) => ({
        productionLineScheduleId: row.scheduleId,
        plannedQuantity: parseQuantity(row.quantity),
      })),
    });
  }

  const change = (key: string, patch: { scheduleId?: string; quantity?: string }) =>
    setRows((all) => all.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  return (
    <Card className="max-w-3xl">
      <form noValidate onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted">
          Allocated {quantity(String(total))} of {quantity(order.targetQuantity)}. Schedules between
          the planned dates are offered.{' '}
          <RecordLink to="/production/schedules">Manage line schedules</RecordLink>
        </p>
        {rows.map((row, index) => (
          <fieldset key={row.key} className="grid gap-3 sm:grid-cols-[1fr_10rem_auto]">
            <legend className="sr-only">Allocation {index + 1}</legend>
            <SelectField
              label="Schedule"
              required
              value={row.scheduleId}
              error={submitted && !row.scheduleId ? 'Choose a schedule' : undefined}
              onChange={(event) => change(row.key, { scheduleId: event.target.value })}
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
              value={row.quantity}
              error={submitted && !positive(row.quantity) ? QUANTITY_HINT : undefined}
              onChange={(event) => change(row.key, { quantity: event.target.value })}
            />
            <Button
              variant="ghost"
              className="self-end"
              aria-label={`Remove allocation ${index + 1}`}
              onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}
            >
              Remove
            </Button>
          </fieldset>
        ))}
        <FormError error={failure ?? schedules.error} />
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() =>
              setRows((all) => [...all, { key: crypto.randomUUID(), scheduleId: '', quantity: '' }])
            }
          >
            Add schedule
          </Button>
          <Button type="submit" disabled={busy}>
            Save allocation
          </Button>
        </div>
      </form>
    </Card>
  );
}

/**
 * One idempotency key per intended entry: a retry after a lost response reuses
 * it, and editing any value starts a new one.
 */
function useEntryKey() {
  const key = useRef(crypto.randomUUID());
  return {
    current: () => key.current,
    renew: () => {
      key.current = crypto.randomUUID();
    },
  };
}

export function OutputForm({ order }: { order: Order }) {
  const { save, failure, busy } = useSave();
  const key = useEntryKey();
  const [values, setValues] = useState({
    scheduleId: order.allocations[0]?.productionLineScheduleId ?? '',
    quantity: '',
    batchId: '',
    notes: '',
  });
  const [submitted, setSubmitted] = useState(false);
  const change = (patch: Partial<typeof values>) => {
    key.renew();
    setValues((current) => ({ ...current, ...patch }));
  };
  const batches = [...new Map(order.results.map((r) => [r.batch.id, r.batch])).values()];

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!values.scheduleId || !positive(values.quantity)) return;
    const saved = await save('POST', `/production/orders/${order.id}/results`, {
      productionLineScheduleId: values.scheduleId,
      producedQuantity: parseQuantity(values.quantity),
      ...(values.batchId && { batchId: values.batchId }),
      notes: values.notes.trim() || null,
      idempotencyKey: key.current(),
    });
    if (saved) {
      setSubmitted(false);
      change({ quantity: '', notes: '' });
    }
  }

  return (
    <Card className="max-w-2xl">
      <form noValidate onSubmit={(event) => void submit(event)} className="space-y-3">
        <SelectField
          label="Schedule"
          required
          value={values.scheduleId}
          onChange={(event) => change({ scheduleId: event.target.value })}
        >
          {order.allocations.map((a) => (
            <option key={a.productionLineScheduleId} value={a.productionLineScheduleId}>
              {scheduleLabel(a.schedule)}
            </option>
          ))}
        </SelectField>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Produced quantity"
            required
            inputMode="decimal"
            autoComplete="off"
            value={values.quantity}
            error={submitted && !positive(values.quantity) ? QUANTITY_HINT : undefined}
            onChange={(event) => change({ quantity: event.target.value })}
          />
          <SelectField
            label="Batch"
            value={values.batchId}
            onChange={(event) => change({ batchId: event.target.value })}
          >
            <option value="">New batch</option>
            {batches.map((batch) => (
              <option key={batch.id} value={batch.id}>
                {batch.batchNumber}
              </option>
            ))}
          </SelectField>
        </div>
        <Field
          label="Notes"
          maxLength={500}
          value={values.notes}
          onChange={(event) => change({ notes: event.target.value })}
        />
        <FormError error={failure} />
        <Button type="submit" disabled={busy}>
          Record output
        </Button>
      </form>
    </Card>
  );
}

export function ConsumptionForm({ order }: { order: Order }) {
  const { save, failure, busy } = useSave();
  const key = useEntryKey();
  const open = order.reservations
    .map((r) => ({
      ...r,
      outstanding:
        Number(r.reservedQuantity) - Number(r.consumedQuantity) - Number(r.releasedQuantity),
    }))
    .filter((r) => r.outstanding > 0.00005);
  const [chosen, setChosen] = useState('');
  const [amount, setAmount] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const reservation = open.find((r) => r.id === chosen);

  if (open.length === 0) {
    return <p className="text-sm text-muted">All reserved material has been used.</p>;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!reservation || !positive(amount)) return;
    const saved = await save('POST', `/production/orders/${order.id}/material-consumptions`, {
      materialId: reservation.item.materialId,
      warehouseId: reservation.warehouse.id,
      quantity: parseQuantity(amount),
      idempotencyKey: key.current(),
    });
    if (saved) {
      key.renew();
      setSubmitted(false);
      setChosen('');
      setAmount('');
    }
  }

  return (
    <Card className="max-w-2xl">
      <form noValidate onSubmit={(event) => void submit(event)} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
          <SelectField
            label="Reserved material"
            required
            value={chosen}
            error={submitted && !reservation ? 'Choose a material' : undefined}
            onChange={(event) => {
              key.renew();
              setChosen(event.target.value);
            }}
          >
            <option value="">Choose…</option>
            {open.map((r) => (
              <option key={r.id} value={r.id}>
                {r.item.material.materialCode} · {r.item.material.name} —{' '}
                {quantity(String(r.outstanding.toFixed(4)))} {r.item.material.unit} in{' '}
                {r.warehouse.warehouseCode}
              </option>
            ))}
          </SelectField>
          <Field
            label="Quantity used"
            required
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            error={submitted && !positive(amount) ? QUANTITY_HINT : undefined}
            onChange={(event) => {
              key.renew();
              setAmount(event.target.value);
            }}
          />
        </div>
        <FormError error={failure} />
        <Button type="submit" disabled={busy}>
          Record consumption
        </Button>
      </form>
    </Card>
  );
}
