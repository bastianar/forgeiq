import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Pending, useRecord } from '@/components/data-display/record';
import { FormError } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, SelectField } from '@/components/ui/field';
import { humanize, parseQuantity, quantity } from '@/features/inventory/inventory';
import { useLookup, withCurrent, type Option } from '@/features/master-data/services/api';
import { day, PRIORITIES, PRODUCTION_LOOKUPS, type Order } from '@/features/production/production';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

function Form({ record }: { record: Order | undefined }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [values, setValues] = useState({
    productId: record?.productId ?? '',
    bomId: record?.bomId ?? '',
    productionLineId: record?.productionLineId ?? '',
    outputWarehouseId: record?.outputWarehouseId ?? '',
    targetQuantity: record ? quantity(record.targetQuantity) : '',
    plannedStartDate: record ? day(record.plannedStartDate) : '',
    plannedEndDate: record ? day(record.plannedEndDate) : '',
    priority: record?.priority ?? 'MEDIUM',
  });
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const products = useLookup(PRODUCTION_LOOKUPS.products);
  const lines = useLookup(PRODUCTION_LOOKUPS.lines);
  const warehouses = useLookup(PRODUCTION_LOOKUPS.warehouses);
  const boms = useLookup(
    values.productId
      ? {
          path: '/production/boms',
          params: { productId: values.productId, isActive: 'true' },
          label: (r) => `Version ${String(r.version)}`,
        }
      : undefined,
  );

  const change = (patch: Partial<typeof values>) =>
    setValues((current) => ({ ...current, ...patch }));
  const target = parseQuantity(values.targetQuantity);
  const errors = {
    productId: values.productId ? undefined : 'Choose a product',
    bomId: values.bomId ? undefined : 'Choose a BOM version',
    productionLineId: values.productionLineId ? undefined : 'Choose a line',
    outputWarehouseId: values.outputWarehouseId ? undefined : 'Choose a warehouse',
    targetQuantity:
      Number(target ?? 0) > 0 ? undefined : 'Enter a quantity above zero, comma for decimals',
    plannedStartDate: values.plannedStartDate ? undefined : 'Choose a date',
    plannedEndDate:
      values.plannedEndDate && values.plannedEndDate >= values.plannedStartDate
        ? undefined
        : 'Choose a date on or after the start',
  };
  const shown = (name: keyof typeof errors) => (submitted ? errors[name] : undefined);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    setFailure(null);
    try {
      const saved = await apiRequest<Order>({
        method: record ? 'PATCH' : 'POST',
        url: record ? `/production/orders/${record.id}` : '/production/orders',
        data: { ...values, targetQuantity: target },
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('production') });
      await navigate(`/production/orders/${saved.id}`);
    } catch (error) {
      setFailure(error);
      setBusy(false);
    }
  }

  const select = (
    name: 'productId' | 'bomId' | 'productionLineId' | 'outputWarehouseId',
    label: string,
    options: Option[],
  ) => (
    <SelectField
      label={label}
      required
      value={values[name]}
      error={shown(name)}
      onChange={(event) =>
        change({
          [name]: event.target.value,
          // A BOM belongs to one product.
          ...(name === 'productId' && { bomId: '' }),
        })
      }
    >
      <option value="">Choose…</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </SelectField>
  );

  return (
    <Card className="max-w-2xl">
      <form noValidate onSubmit={(event) => void save(event)} className="space-y-4">
        {select(
          'productId',
          'Product',
          withCurrent(
            products.data ?? [],
            record && {
              value: record.productId,
              label: `${record.product.sku} · ${record.product.name}`,
            },
          ),
        )}
        {select(
          'bomId',
          'BOM version',
          withCurrent(
            boms.data ?? [],
            record && values.productId === record.productId
              ? { value: record.bomId, label: `Version ${record.bom.version}` }
              : undefined,
          ),
        )}
        {select(
          'productionLineId',
          'Production line',
          withCurrent(
            lines.data ?? [],
            record && {
              value: record.productionLineId,
              label: `${record.productionLine.lineCode} · ${record.productionLine.name}`,
            },
          ),
        )}
        {select(
          'outputWarehouseId',
          'Output warehouse',
          withCurrent(
            warehouses.data ?? [],
            record && {
              value: record.outputWarehouseId,
              label: `${record.outputWarehouse.warehouseCode} · ${record.outputWarehouse.name}`,
            },
          ),
        )}
        <Field
          label="Target quantity"
          required
          inputMode="decimal"
          autoComplete="off"
          value={values.targetQuantity}
          error={shown('targetQuantity')}
          onChange={(event) => change({ targetQuantity: event.target.value })}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Planned start"
            type="date"
            required
            value={values.plannedStartDate}
            error={shown('plannedStartDate')}
            onChange={(event) => change({ plannedStartDate: event.target.value })}
          />
          <Field
            label="Planned end"
            type="date"
            required
            value={values.plannedEndDate}
            error={shown('plannedEndDate')}
            onChange={(event) => change({ plannedEndDate: event.target.value })}
          />
        </div>
        <SelectField
          label="Priority"
          value={values.priority}
          onChange={(event) =>
            change({ priority: event.target.value as (typeof PRIORITIES)[number] })
          }
        >
          {PRIORITIES.map((value) => (
            <option key={value} value={value}>
              {humanize(value)}
            </option>
          ))}
        </SelectField>
        <FormError
          error={failure ?? products.error ?? boms.error ?? lines.error ?? warehouses.error}
        />
        <Button type="submit" disabled={busy}>
          Save draft
        </Button>
      </form>
    </Card>
  );
}

export function Component() {
  const { id } = useParams();
  const record = useRecord<Order>('/production/orders', id);
  return (
    <>
      <PageHeader
        title={id ? 'Edit production order' : 'New production order'}
        description="Saved as a draft. Allocate schedules and plan it from the next screen."
      />
      {id && !(record.data && record.isFetchedAfterMount) ? (
        <Pending query={record} />
      ) : (
        <Form record={record.data} />
      )}
    </>
  );
}
