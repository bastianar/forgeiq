import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { FormError, SuccessMessage } from '@/components/feedback/form-message';
import { ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, SelectField, TextareaField } from '@/components/ui/field';
import { BOMS } from '@/features/master-data/resources';
import {
  fetchRecord,
  LOOKUPS,
  saveRecord,
  useLookup,
  withCurrent,
  type Option,
} from '@/features/master-data/services/api';
import { queryKeys } from '@/lib/query-keys';
import { toApiError } from '@/services/api-client';
import { useCan } from '@/stores/auth-store';

export interface Bom {
  id: string;
  version: number;
  description: string | null;
  isActive: boolean;
  product: { id: string; sku: string; name: string };
  items: {
    materialId: string;
    quantityRequired: string;
    wastePercentage: string;
    material: { materialCode: string; name: string; unit: string };
  }[];
}

const number = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, message);

const itemsSchema = z
  .array(
    z.object({
      materialId: z.string().min(1, 'Choose a material'),
      quantityRequired: number('Enter a quantity').refine(
        (value) => Number(value) > 0,
        'Must be greater than zero',
      ),
      wastePercentage: number('Enter 0 or more'),
    }),
  )
  .min(1, 'Add at least one material')
  .refine(
    (items) => new Set(items.map((item) => item.materialId)).size === items.length,
    'Each material can appear only once',
  );

const schema = z.object({
  productId: z.string(),
  description: z.string().trim().max(1000),
  items: itemsSchema,
});
const createSchema = schema.extend({ productId: z.string().min(1, 'Choose a product') });

const emptyItem = { materialId: '', quantityRequired: '', wastePercentage: '0' };

function valuesOf(bom?: Bom) {
  return {
    productId: bom?.product.id ?? '',
    description: bom?.description ?? '',
    items: bom?.items.map(({ materialId, quantityRequired, wastePercentage }) => ({
      materialId,
      quantityRequired,
      wastePercentage,
    })) ?? [emptyItem],
  };
}

function BomForm({
  bom,
  products,
  materials,
}: {
  bom?: Bom;
  products: Option[];
  materials: Option[];
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const mayWrite = useCan(BOMS.update);
  const [failure, setFailure] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState<'status' | 'version' | null>(null);
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty, dirtyFields },
  } = useForm({
    resolver: zodResolver(bom ? schema : createSchema),
    defaultValues: valuesOf(bom),
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'items' });

  async function run(action: () => Promise<unknown>) {
    setFailure(null);
    setSaved(false);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('master') });
      setSaved(true);
    } catch (error) {
      setFailure(error);
    }
  }

  const save = handleSubmit(({ productId, description, items }) =>
    run(async () => {
      if (!bom) {
        const created = await saveRecord<Bom>(BOMS.path, { productId, description, items });
        void navigate(`${BOMS.path}/${created.id}`, { replace: true });
        return;
      }
      // Untouched materials are not sent, so they cannot undo someone else's change.
      const changes = {
        ...(dirtyFields.description && { description }),
        ...(dirtyFields.items && { items }),
      };
      if (Object.keys(changes).length === 0) return;
      const updated = await saveRecord<Bom>(BOMS.path, changes, bom.id);
      reset(valuesOf(updated));
    }),
  );

  const newVersion = handleSubmit(({ description, items }) =>
    run(async () => {
      const created = await saveRecord<Bom>(`${BOMS.path}/${bom!.id}/versions`, {
        description,
        items,
      });
      void navigate(`${BOMS.path}/${created.id}`);
    }),
  );

  /** A material already on the BOM stays listed even if it has since been deactivated. */
  const optionsFor = (index: number) => {
    const item = bom?.items.find((entry) => entry.materialId === fields[index]?.materialId);
    const current = item && {
      value: item.materialId,
      label: `${item.material.materialCode} · ${item.material.name}`,
    };
    // Readers do not load the material list, so nothing can be said about its status.
    if (!mayWrite) return current ? [current] : [];
    return withCurrent(materials, current);
  };

  return (
    <Card className="max-w-3xl">
      <form noValidate onSubmit={(event) => void save(event)} className="space-y-4">
        {bom ? (
          <p className="text-sm">
            <span className="font-medium">
              {bom.product.sku} · {bom.product.name}
            </span>{' '}
            — version {bom.version}, {bom.isActive ? 'active' : 'inactive'}
          </p>
        ) : (
          <SelectField
            label="Product"
            required
            error={errors.productId?.message}
            {...register('productId')}
          >
            <option value="">Choose…</option>
            {products.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
        )}
        <TextareaField
          label="Description"
          maxLength={1000}
          disabled={!mayWrite}
          {...register('description')}
        />

        <fieldset disabled={!mayWrite} className="space-y-3">
          <legend className="text-sm font-semibold">Materials per unit of product</legend>
          {fields.map((field, index) => (
            <div
              key={field.id}
              role="group"
              aria-label={`Material ${index + 1}`}
              className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[2fr_1fr_1fr_auto]"
            >
              <SelectField
                label="Material"
                required
                error={errors.items?.[index]?.materialId?.message}
                {...register(`items.${index}.materialId`)}
              >
                <option value="">Choose…</option>
                {optionsFor(index).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectField>
              <Field
                label="Quantity"
                required
                inputMode="decimal"
                error={errors.items?.[index]?.quantityRequired?.message}
                {...register(`items.${index}.quantityRequired`)}
              />
              <Field
                label="Waste %"
                required
                inputMode="decimal"
                error={errors.items?.[index]?.wastePercentage?.message}
                {...register(`items.${index}.wastePercentage`)}
              />
              {mayWrite && (
                <Button variant="ghost" className="self-end" onClick={() => remove(index)}>
                  Remove
                </Button>
              )}
            </div>
          ))}
          <p role="alert" className="text-sm text-danger">
            {errors.items?.root?.message ?? errors.items?.message}
          </p>
          {mayWrite && (
            <Button variant="outline" onClick={() => append(emptyItem)}>
              Add material
            </Button>
          )}
        </fieldset>

        <FormError error={failure} />
        <SuccessMessage show={saved && !isDirty}>Changes saved</SuccessMessage>
        {mayWrite ? (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={isSubmitting}>
              {bom ? 'Save changes' : 'Create BOM'}
            </Button>
            {bom && (
              <>
                <Button variant="outline" onClick={() => setConfirming('version')}>
                  Save as new version
                </Button>
                <Button variant="outline" onClick={() => setConfirming('status')}>
                  {bom.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              </>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted">You can view this BOM but not change it.</p>
        )}
        <Link to={BOMS.path} className="inline-block text-sm text-primary underline">
          Back to all BOMs
        </Link>
      </form>
      {bom && (
        <ConfirmDialog
          open={confirming !== null}
          title={
            confirming === 'version'
              ? 'Create a new version?'
              : `${bom.isActive ? 'Deactivate' : 'Activate'} this BOM?`
          }
          confirmLabel={confirming === 'version' ? 'Create version' : 'Confirm'}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const intent = confirming;
            setConfirming(null);
            if (intent === 'version') void newVersion();
            if (intent === 'status') {
              void run(() => saveRecord(BOMS.path, { isActive: !bom.isActive }, bom.id));
            }
          }}
        >
          {confirming === 'version'
            ? `Version ${bom.version} stays as it is. The materials shown here become a new version.`
            : 'Only the status changes; unsaved edits are not included.'}
        </ConfirmDialog>
      )}
    </Card>
  );
}

export function Component() {
  const { id } = useParams();
  const mayWrite = useCan(BOMS.create);
  const bom = useQuery({
    queryKey: queryKeys.list('master', BOMS.path, { id }),
    queryFn: () => fetchRecord<Bom & Record<string, unknown>>(BOMS.path, id!),
    enabled: id !== undefined,
    refetchOnMount: 'always',
  });
  // The form keeps its own copy of the record, so it waits for a fresh one.
  const products = useLookup(LOOKUPS.products, !id);
  const materials = useLookup(LOOKUPS.materials, mayWrite);
  const failed = bom.error ?? products.error ?? materials.error;
  const waiting =
    (id && !bom.isFetchedAfterMount) ||
    (!id && !products.data) ||
    (mayWrite && materials.data === undefined);

  return (
    <>
      <PageHeader title={id ? 'BOM details' : 'New BOM'} description={BOMS.description} />
      {!id && !mayWrite ? (
        <ErrorState title="Access denied" description="Your role cannot add this record." />
      ) : failed ? (
        <ErrorState
          description={toApiError(failed).message}
          onRetry={() =>
            void Promise.all([id && bom.refetch(), products.refetch(), materials.refetch()])
          }
        />
      ) : waiting ? (
        <LoadingState label="Loading BOM" />
      ) : (
        <BomForm
          key={id ?? 'new'}
          products={products.data ?? []}
          materials={materials.data ?? []}
          {...(bom.data && { bom: bom.data })}
        />
      )}
    </>
  );
}
