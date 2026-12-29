import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { FormError } from '@/components/feedback/form-message';
import { EmptyState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, SelectField } from '@/components/ui/field';
import { parseQuantity, quantity } from '@/features/inventory/inventory';
import { useLookup } from '@/features/master-data/services/api';
import {
  materialLabel,
  PROCUREMENT_LOOKUPS,
  type Order,
  type Receipt,
} from '@/features/procurement/procurement';
import { Pending, useRecord } from '@/components/data-display/record';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

/** Quantities have four decimals, so they are added as whole ten-thousandths. */
const units = (value: string) => Math.round(Number(value) * 10_000);

function Form({ order }: { order: Order }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const warehouses = useLookup(PROCUREMENT_LOOKUPS.warehouses);
  const open = order.items.filter(
    (item) => units(item.orderedQuantity) > units(item.receivedQuantity),
  );
  const [warehouseId, setWarehouseId] = useState('');
  const [values, setValues] = useState<Record<string, { accepted: string; rejected: string }>>({});
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  /** An untouched line is simply not part of this delivery. */
  const read = (id: string) => {
    const typed = values[id] ?? { accepted: '', rejected: '' };
    const accepted = parseQuantity(typed.accepted.trim() || '0');
    const rejected = parseQuantity(typed.rejected.trim() || '0');
    if (accepted === null || rejected === null) return null;
    return { accepted: units(accepted), rejected: units(rejected) };
  };
  const problem = (item: Order['items'][number]) => {
    const line = read(item.id);
    if (!line) return 'Use a comma for decimals';
    const remaining = units(item.orderedQuantity) - units(item.receivedQuantity);
    return line.accepted + line.rejected > remaining ? 'More than is still expected' : undefined;
  };
  const delivered = open.flatMap((item) => {
    const line = read(item.id);
    if (!line || line.accepted + line.rejected === 0) return [];
    return [
      {
        purchaseOrderItemId: item.id,
        receivedQuantity: String((line.accepted + line.rejected) / 10_000),
        acceptedQuantity: String(line.accepted / 10_000),
        rejectedQuantity: String(line.rejected / 10_000),
      },
    ];
  });

  async function save(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!warehouseId || delivered.length === 0 || open.some(problem)) return;
    setBusy(true);
    setFailure(null);
    try {
      const saved = await apiRequest<Receipt>({
        method: 'POST',
        url: '/procurement/goods-receipts',
        data: { purchaseOrderId: order.id, warehouseId, items: delivered },
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('procurement') });
      await navigate(`/procurement/receipts/${saved.id}`);
    } catch (error) {
      setFailure(error);
      setBusy(false);
    }
  }

  const change = (id: string, field: 'accepted' | 'rejected', value: string) =>
    setValues((all) => ({
      ...all,
      [id]: { accepted: '', rejected: '', ...all[id], [field]: value },
    }));

  return (
    <Card className="max-w-2xl">
      <form noValidate onSubmit={(event) => void save(event)} className="space-y-4">
        <SelectField
          label="Into warehouse"
          required
          value={warehouseId}
          error={submitted && !warehouseId ? 'Choose a warehouse' : undefined}
          onChange={(event) => setWarehouseId(event.target.value)}
        >
          <option value="">Choose…</option>
          {warehouses.data?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
        {open.map((item) => (
          <fieldset key={item.id} className="space-y-2">
            <legend className="text-sm font-semibold">{materialLabel(item.material)}</legend>
            <p className="text-sm text-muted">
              Still expected:{' '}
              {quantity(
                String((units(item.orderedQuantity) - units(item.receivedQuantity)) / 10_000),
              )}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Accepted"
                inputMode="decimal"
                autoComplete="off"
                value={values[item.id]?.accepted ?? ''}
                error={submitted ? problem(item) : undefined}
                onChange={(event) => change(item.id, 'accepted', event.target.value)}
              />
              <Field
                label="Rejected"
                inputMode="decimal"
                autoComplete="off"
                value={values[item.id]?.rejected ?? ''}
                onChange={(event) => change(item.id, 'rejected', event.target.value)}
              />
            </div>
          </fieldset>
        ))}
        {submitted && delivered.length === 0 && (
          <p role="alert" className="text-sm text-danger">
            Enter what arrived for at least one material.
          </p>
        )}
        <FormError error={failure ?? warehouses.error} />
        <Button type="submit" disabled={busy}>
          Save draft receipt
        </Button>
      </form>
    </Card>
  );
}

export function Component() {
  const [params] = useSearchParams();
  const id = params.get('order') ?? undefined;
  const order = useRecord<Order>('/procurement/purchase-orders', id);
  return (
    <>
      <PageHeader
        title="Receive goods"
        description="Saved as a draft. Stock changes only when you confirm it."
      />
      {!id ? (
        <EmptyState
          title="Choose a purchase order first"
          description="Open a sent order and select “Receive goods”."
        />
      ) : !order.data ? (
        <Pending query={order} />
      ) : (
        <Form order={order.data} />
      )}
    </>
  );
}
