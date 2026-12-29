import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { FormError } from '@/components/feedback/form-message';
import { EmptyState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, SelectField } from '@/components/ui/field';
import { money, parseQuantity, quantity } from '@/features/inventory/inventory';
import { useLookup, withCurrent } from '@/features/master-data/services/api';
import {
  materialLabel,
  PROCUREMENT_LOOKUPS,
  type Order,
  type Requisition,
} from '@/features/procurement/procurement';
import { Pending, useRecord } from '@/components/data-display/record';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format();

/** Money is typed like quantities, with at most two decimals. */
function parsePrice(value: string): string | null {
  const parsed = parseQuantity(value);
  return parsed !== null && (parsed.split('.')[1]?.length ?? 0) <= 2 ? parsed : null;
}

function Form({ requisition, order }: { requisition: Requisition; order: Order | undefined }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const suppliers = useLookup(PROCUREMENT_LOOKUPS.suppliers);
  const [supplierId, setSupplierId] = useState(order?.supplierId ?? '');
  const [orderDate, setOrderDate] = useState(order?.orderDate.slice(0, 10) ?? today);
  const [expected, setExpected] = useState(order?.expectedDeliveryDate?.slice(0, 10) ?? '');
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (order?.items ?? []).map((item) => [item.materialId, quantity(item.unitPrice)]),
    ),
  );
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const total = requisition.items.reduce(
    (sum, item) =>
      sum + Number(item.requestedQuantity) * Number(parsePrice(prices[item.materialId] ?? '') ?? 0),
    0,
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    const missing = requisition.items.some((item) => !parsePrice(prices[item.materialId] ?? ''));
    if (!supplierId || !orderDate || missing) return;
    setBusy(true);
    setFailure(null);
    try {
      const saved = await apiRequest<Order>({
        method: order ? 'PATCH' : 'POST',
        url: order ? `/procurement/purchase-orders/${order.id}` : '/procurement/purchase-orders',
        data: {
          ...(!order && { requisitionId: requisition.id }),
          supplierId,
          orderDate,
          expectedDeliveryDate: expected || null,
          items: requisition.items.map((item) => ({
            materialId: item.materialId,
            orderedQuantity: item.requestedQuantity,
            unitPrice: parsePrice(prices[item.materialId] ?? ''),
          })),
        },
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('procurement') });
      await navigate(`/procurement/orders/${saved.id}`);
    } catch (error) {
      setFailure(error);
      setBusy(false);
    }
  }

  const options = withCurrent(
    suppliers.data ?? [],
    order && { value: order.supplierId, label: order.supplier.name },
  );

  return (
    <Card className="max-w-2xl">
      <form noValidate onSubmit={(event) => void save(event)} className="space-y-4">
        <SelectField
          label="Supplier"
          required
          value={supplierId}
          error={submitted && !supplierId ? 'Choose a supplier' : undefined}
          onChange={(event) => setSupplierId(event.target.value)}
        >
          <option value="">Choose…</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Order date"
            type="date"
            required
            value={orderDate}
            error={submitted && !orderDate ? 'Enter the order date' : undefined}
            onChange={(event) => setOrderDate(event.target.value)}
          />
          <Field
            label="Expected delivery"
            type="date"
            min={orderDate}
            value={expected}
            onChange={(event) => setExpected(event.target.value)}
          />
        </div>
        {requisition.items.map((item) => (
          <Field
            key={item.id}
            label={`Unit price (IDR): ${materialLabel(item.material)}`}
            hint={`Quantity ${quantity(item.requestedQuantity)}, from the requisition`}
            required
            inputMode="decimal"
            autoComplete="off"
            value={prices[item.materialId] ?? ''}
            error={
              submitted && !parsePrice(prices[item.materialId] ?? '')
                ? 'Enter a price, at most two decimals with a comma'
                : undefined
            }
            onChange={(event) =>
              setPrices((current) => ({ ...current, [item.materialId]: event.target.value }))
            }
          />
        ))}
        <p className="text-sm font-medium">Total: {money(String(total))}</p>
        <FormError error={failure ?? suppliers.error} />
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
  const order = useRecord<Order>('/procurement/purchase-orders', id);
  const requisitionId = order.data?.requisitionId ?? params.get('requisition') ?? undefined;
  const requisition = useRecord<Requisition>('/procurement/requisitions', requisitionId);

  return (
    <>
      <PageHeader
        title={id ? 'Edit purchase order' : 'New purchase order'}
        description="Materials and quantities come from the approved requisition."
      />
      {!id && !requisitionId ? (
        <EmptyState
          title="Choose a requisition first"
          description="Open an approved requisition and select “Create purchase order”."
        />
      ) : id && !(order.data && order.isFetchedAfterMount) ? (
        <Pending query={order} />
      ) : !requisition.data ? (
        <Pending query={requisition} />
      ) : (
        <Form requisition={requisition.data} order={order.data} />
      )}
    </>
  );
}
