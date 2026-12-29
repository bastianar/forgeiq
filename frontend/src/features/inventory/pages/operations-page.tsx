import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { FormError, SuccessMessage } from '@/components/feedback/form-message';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, SelectField, TextareaField } from '@/components/ui/field';
import {
  humanize,
  parseQuantity,
  quantity,
  STATUSES,
  STOCK_LOOKUPS,
  type Balance,
} from '@/features/inventory/inventory';
import { fetchPage, useLookup, type Option } from '@/features/master-data/services/api';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest, toApiError } from '@/services/api-client';
import { useCurrentUser } from '@/stores/auth-store';

type FieldName =
  | 'warehouseId'
  | 'fromWarehouseId'
  | 'toWarehouseId'
  | 'direction'
  | 'status'
  | 'fromStatus'
  | 'toStatus'
  | 'notes'
  | 'reason';

interface Operation {
  path: string;
  label: string;
  permission: string;
  help: string;
  fields: FieldName[];
}

const OPERATIONS: Operation[] = [
  {
    path: 'stock-in',
    label: 'Stock in',
    permission: 'inventory.stock_in',
    help: 'Adds Available stock. Supplier deliveries are received through procurement.',
    fields: ['warehouseId', 'notes'],
  },
  {
    path: 'stock-out',
    label: 'Stock out',
    permission: 'inventory.stock_out',
    help: 'Issues Available stock that is not reserved.',
    fields: ['warehouseId', 'notes'],
  },
  {
    path: 'transfers',
    label: 'Transfer',
    permission: 'inventory.transfer',
    help: 'Moves stock between warehouses and keeps its status. Products in process, on quality hold or in rework cannot be moved.',
    fields: ['fromWarehouseId', 'toWarehouseId', 'status', 'notes'],
  },
  {
    path: 'adjustments',
    label: 'Adjustment',
    permission: 'inventory.adjust',
    help: 'Corrects the recorded quantity, for example after a stock count.',
    fields: ['warehouseId', 'direction', 'status', 'reason'],
  },
  {
    path: 'reclassifications',
    label: 'Change status',
    permission: 'inventory.reclassify',
    help: 'Moves stock between statuses in one warehouse. The physical total is unchanged.',
    fields: ['warehouseId', 'fromStatus', 'toStatus', 'reason'],
  },
];

const REQUIRED: Partial<Record<FieldName, string>> = {
  warehouseId: 'Choose a warehouse',
  fromWarehouseId: 'Choose the source warehouse',
  toWarehouseId: 'Choose the destination warehouse',
  reason: 'Enter a reason',
};

const schemaFor = ({ fields }: Operation) =>
  z
    .object(
      Object.fromEntries([
        ['itemId', z.string().min(1, 'Choose an item')],
        [
          'quantity',
          z
            .string()
            .trim()
            .refine(
              (value) => parseQuantity(value) !== null,
              'Use a comma for decimals, for example 1,5 (at most 4 decimals)',
            )
            .refine((value) => Number(parseQuantity(value) ?? 1) > 0, 'Must be greater than zero'),
        ],
        ...fields.map(
          (name) =>
            [name, REQUIRED[name] ? z.string().trim().min(1, REQUIRED[name]) : z.string()] as const,
        ),
      ]),
    )
    .superRefine((values, context) => {
      for (const [first, second, message] of [
        ['fromWarehouseId', 'toWarehouseId', 'Choose a different destination warehouse'],
        ['fromStatus', 'toStatus', 'Choose a different target status'],
      ] as const) {
        if (values[first] && values[first] === values[second]) {
          context.addIssue({ code: 'custom', path: [second], message });
        }
      }
    });

const TEXT_FIELDS: FieldName[] = ['notes', 'reason'];

const DEFAULTS: Record<string, string> = {
  itemId: '',
  quantity: '',
  warehouseId: '',
  fromWarehouseId: '',
  toWarehouseId: '',
  direction: 'IN',
  status: 'AVAILABLE',
  fromStatus: 'AVAILABLE',
  toStatus: 'QUARANTINED',
  notes: '',
  reason: '',
};

const statusOptions = STATUSES.map((value) => ({ value, label: humanize(value) }));
const options = (list: Option[]) =>
  list.map((option) => (
    <option key={option.value} value={option.value}>
      {option.label}
    </option>
  ));

function OperationForm({
  operation,
  items,
  warehouses,
}: {
  operation: Operation;
  items: Option[];
  warehouses: Option[];
}) {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  // A retry of the same values reuses the key, so the stock cannot move twice.
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const {
    register,
    control,
    handleSubmit,
    reset,
    getValues,
    formState: { errors },
  } = useForm<Record<string, string>>({
    resolver: zodResolver(schemaFor(operation)),
    defaultValues: DEFAULTS,
  });

  const [itemId, warehouseId, fromWarehouseId] = useWatch({
    control,
    name: ['itemId', 'warehouseId', 'fromWarehouseId'],
  });
  const source = operation.fields.includes('fromWarehouseId') ? fromWarehouseId : warehouseId;
  const params = { itemId: itemId ?? '', warehouseId: source ?? '', limit: 10 };
  const balances = useQuery({
    queryKey: queryKeys.list('inventory', 'selected', params),
    queryFn: () => fetchPage<Balance>('/inventory/balances', params),
    enabled: Boolean(itemId && source),
  });

  async function send(values: Record<string, string>) {
    setFailure(null);
    setSaved(false);
    setBusy(true);
    const body = Object.fromEntries(
      ['itemId', 'quantity', ...operation.fields].map((name) => [name, values[name]?.trim()]),
    );
    body.quantity = parseQuantity(values.quantity ?? '') ?? '';
    const signature = JSON.stringify([operation.path, body]);
    if (attempt.current?.signature !== signature) {
      attempt.current = { signature, key: crypto.randomUUID() };
    }
    try {
      await apiRequest({
        method: 'POST',
        url: `/inventory/${operation.path}`,
        data: { ...body, idempotencyKey: attempt.current.key },
      });
      attempt.current = null;
      reset({ ...getValues(), quantity: '', notes: '', reason: '' });
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('inventory') });
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  }

  const field = (name: FieldName) => {
    const common = { error: errors[name]?.message, ...register(name) };
    switch (name) {
      case 'warehouseId':
      case 'fromWarehouseId':
      case 'toWarehouseId':
        return (
          <SelectField
            key={name}
            label={
              name === 'warehouseId'
                ? 'Warehouse'
                : name === 'fromWarehouseId'
                  ? 'From warehouse'
                  : 'To warehouse'
            }
            required
            {...common}
          >
            <option value="">Choose…</option>
            {options(warehouses)}
          </SelectField>
        );
      case 'direction':
        return (
          <SelectField key={name} label="Direction" required {...common}>
            <option value="IN">Increase</option>
            <option value="OUT">Decrease</option>
          </SelectField>
        );
      case 'status':
      case 'fromStatus':
      case 'toStatus':
        return (
          <SelectField
            key={name}
            label={
              name === 'status' ? 'Status' : name === 'fromStatus' ? 'From status' : 'To status'
            }
            required
            {...common}
          >
            {options(statusOptions)}
          </SelectField>
        );
      default:
        return (
          <TextareaField
            key={name}
            label={name === 'reason' ? 'Reason' : 'Notes'}
            required={name === 'reason'}
            maxLength={500}
            {...common}
          />
        );
    }
  };

  /** Everything that will be recorded, in words, because it cannot be edited later. */
  const review = (values: Record<string, string>): [string, string][] => {
    const labelOf = (list: Option[], value = '') =>
      list.find((option) => option.value === value)?.label ?? '';
    const rows: Record<FieldName, [string, string]> = {
      warehouseId: ['Warehouse', labelOf(warehouses, values.warehouseId)],
      fromWarehouseId: ['From', labelOf(warehouses, values.fromWarehouseId)],
      toWarehouseId: ['To', labelOf(warehouses, values.toWarehouseId)],
      direction: ['Direction', values.direction === 'IN' ? 'Increase' : 'Decrease'],
      status: ['Status', humanize(values.status ?? '')],
      fromStatus: ['From status', humanize(values.fromStatus ?? '')],
      toStatus: ['To status', humanize(values.toStatus ?? '')],
      notes: ['Notes', values.notes?.trim() || '—'],
      reason: ['Reason', values.reason?.trim() ?? ''],
    };
    return [
      ['Item', labelOf(items, values.itemId)],
      // The item label ends with its unit.
      ['Quantity', quantity(parseQuantity(values.quantity ?? '') ?? '0')],
      ...operation.fields.map((name) => rows[name]),
    ];
  };

  return (
    <Card className="max-w-xl">
      <p className="mb-4 text-sm text-muted">{operation.help}</p>
      <form
        noValidate
        onSubmit={(event) => void handleSubmit(setPending)(event)}
        className="space-y-4"
      >
        <SelectField label="Item" required error={errors.itemId?.message} {...register('itemId')}>
          <option value="">Choose…</option>
          {options(items)}
        </SelectField>
        {operation.fields.filter((name) => !TEXT_FIELDS.includes(name)).map(field)}
        <Field
          label="Quantity"
          hint="Comma for decimals: 1,5. A dot separates thousands."
          required
          inputMode="decimal"
          autoComplete="off"
          error={errors.quantity?.message}
          {...register('quantity')}
        />
        {operation.fields.filter((name) => TEXT_FIELDS.includes(name)).map(field)}
        {balances.data && (
          <p className="text-sm text-muted">
            In the {operation.fields.includes('fromWarehouseId') ? 'source ' : ''}warehouse now:{' '}
            {balances.data.data.length === 0
              ? 'no stock'
              : balances.data.data
                  .map(
                    (row) =>
                      `${humanize(row.status)} ${quantity(row.quantityOnHand)}` +
                      (Number(row.quantityReserved) > 0
                        ? ` (${quantity(row.quantityReserved)} reserved)`
                        : ''),
                  )
                  .join(', ')}
          </p>
        )}
        <FormError error={failure} />
        <SuccessMessage show={saved}>Stock updated</SuccessMessage>
        <Button type="submit" disabled={busy}>
          Record {operation.label.toLowerCase()}
        </Button>
      </form>
      <ConfirmDialog
        open={pending !== null}
        title={`Record this ${operation.label.toLowerCase()}?`}
        confirmLabel="Confirm"
        onCancel={() => setPending(null)}
        onConfirm={() => {
          const values = pending;
          setPending(null);
          if (values) void send(values);
        }}
      >
        {pending && (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-foreground">
              {review(pending).map(([term, value]) => (
                <div key={term} className="contents">
                  <dt className="text-muted">{term}</dt>
                  <dd className="font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3">Stock records cannot be edited afterwards.</p>
          </>
        )}
      </ConfirmDialog>
    </Card>
  );
}

export function Component() {
  const permissions = useCurrentUser()?.permissions ?? [];
  const allowed = OPERATIONS.filter((operation) => permissions.includes(operation.permission));
  const [selected, setSelected] = useState('');
  const operation = allowed.find((candidate) => candidate.path === selected) ?? allowed[0];
  const items = useLookup(STOCK_LOOKUPS.items, allowed.length > 0);
  const warehouses = useLookup(STOCK_LOOKUPS.warehouses, allowed.length > 0);
  const failed = items.error ?? warehouses.error;

  return (
    <>
      <PageHeader title="Stock operations" description="Record a stock movement or correction." />
      {!operation ? (
        <EmptyState
          title="No stock operations"
          description="Your role can view inventory but not change it."
        />
      ) : failed ? (
        <ErrorState
          description={toApiError(failed).message}
          onRetry={() => void Promise.all([items.refetch(), warehouses.refetch()])}
        />
      ) : !items.data || !warehouses.data ? (
        <LoadingState label="Loading items" />
      ) : (
        <>
          <div role="group" aria-label="Operation" className="mb-4 flex flex-wrap gap-2">
            {allowed.map((candidate) => (
              <Button
                key={candidate.path}
                variant={candidate === operation ? 'primary' : 'outline'}
                aria-pressed={candidate === operation}
                onClick={() => setSelected(candidate.path)}
              >
                {candidate.label}
              </Button>
            ))}
          </div>
          <OperationForm
            key={operation.path}
            operation={operation}
            items={items.data}
            warehouses={warehouses.data}
          />
        </>
      )}
    </>
  );
}
