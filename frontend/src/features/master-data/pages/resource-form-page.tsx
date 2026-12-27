import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, type UseFormRegisterReturn } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { FormError, SuccessMessage } from '@/components/feedback/form-message';
import { ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, SelectField, TextareaField } from '@/components/ui/field';
import type { FieldConfig, ResourceConfig } from '@/features/master-data/resources';
import {
  fetchRecord,
  saveRecord,
  useLookup,
  withCurrent,
  type MasterRecord,
} from '@/features/master-data/services/api';
import { queryKeys } from '@/lib/query-keys';
import { toApiError } from '@/services/api-client';
import { useCan } from '@/stores/auth-store';

/** Catches the obvious mistakes early; the API remains the authority. */
function fieldSchema(field: FieldConfig) {
  let schema = z.string().trim();
  if (field.required) schema = schema.min(1, `Enter ${field.label.toLowerCase()}`);
  if (field.maxLength) schema = schema.max(field.maxLength, `Use at most ${field.maxLength}`);
  if (field.type === 'decimal') {
    return schema.regex(
      field.required ? /^\d+(\.\d+)?$/ : /^(\d+(\.\d+)?)?$/,
      'Enter a number, using a dot for decimals',
    );
  }
  return schema;
}

const initialValue = (field: FieldConfig, record?: MasterRecord) => {
  const value = record ? record[field.name] : field.defaultValue;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
};

const valuesOf = (fields: FieldConfig[], record?: MasterRecord) =>
  Object.fromEntries(fields.map((field) => [field.name, initialValue(field, record)]));

function Input({
  field,
  record,
  error,
  input,
  locked,
}: {
  field: FieldConfig;
  record: MasterRecord | undefined;
  error: string | undefined;
  input: UseFormRegisterReturn;
  locked: boolean;
}) {
  const lookup = useLookup(field.lookup, !locked);
  const common = {
    label: field.label,
    required: field.required ?? false,
    hint: field.hint,
    error,
    disabled: locked,
    ...input,
  };

  if (field.type === 'select' || field.type === 'lookup') {
    const current = record && field.current?.(record);
    const options =
      (record ? undefined : field.createOptions) ??
      field.options ??
      (locked ? (current ? [current] : []) : withCurrent(lookup.data ?? [], current));
    // Re-mounts once the options arrive so the registered value is applied to them.
    return (
      <SelectField
        key={options.length}
        {...common}
        error={error ?? (lookup.isError ? toApiError(lookup.error).message : undefined)}
      >
        <option value="">Choose…</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
    );
  }
  if (field.type === 'textarea') return <TextareaField {...common} />;
  return (
    <Field
      {...common}
      type={field.type === 'decimal' || !field.type ? 'text' : field.type}
      inputMode={field.type === 'decimal' ? 'decimal' : undefined}
      autoComplete="off"
    />
  );
}

function ResourceForm({ resource, record }: { resource: ResourceConfig; record?: MasterRecord }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const mayWrite = useCan(record ? resource.update : resource.create);
  const [failure, setFailure] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const fields = resource.fields;
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<Record<string, string>>({
    resolver: zodResolver(
      z.object(
        Object.fromEntries(
          fields
            .filter((field) => !(record && field.createOnly))
            .map((field) => [field.name, fieldSchema(field)]),
        ),
      ),
    ),
    resetOptions: { keepDirtyValues: true },
    values: valuesOf(fields, record),
  });

  async function run(action: () => Promise<unknown>) {
    setFailure(null);
    setSaved(false);
    try {
      await action();
      await Promise.all(
        ['master', 'lookup'].map((domain) =>
          queryClient.invalidateQueries({ queryKey: queryKeys.all(domain) }),
        ),
      );
      setSaved(true);
    } catch (error) {
      setFailure(error);
    }
  }

  const submit = handleSubmit((values) =>
    run(async () => {
      if (!record) {
        // Blank optional fields are left out; the server applies its defaults.
        const data = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ''));
        const created = await saveRecord(resource.path, data);
        void navigate(`${resource.path}/${created.id}`, { replace: true });
        return;
      }
      // Only edited fields are sent, so stale values cannot undo another change.
      const changes = Object.fromEntries(
        fields
          .filter((field) => !field.createOnly && dirtyFields[field.name])
          .map((field) => [field.name, values[field.name] || null]),
      );
      if (Object.keys(changes).length === 0) return;
      const updated = await saveRecord(resource.path, changes, record.id);
      // The server may normalise input; anything left "edited" would be sent again later.
      reset(valuesOf(fields, updated), { keepDirtyValues: false });
    }),
  );

  const active = record?.isActive === true;
  const action = active ? 'Deactivate' : 'Activate';

  return (
    <Card className="max-w-xl">
      <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
        {fields.map((field) => (
          <Input
            key={field.name}
            field={field}
            record={record}
            error={errors[field.name]?.message}
            input={register(field.name)}
            locked={!mayWrite || Boolean(record && field.createOnly)}
          />
        ))}
        {record && resource.deactivatable && (
          <p className="text-sm">Status: {active ? 'Active' : 'Inactive'}</p>
        )}
        <FormError error={failure} />
        <SuccessMessage show={saved}>Changes saved</SuccessMessage>
        {mayWrite ? (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={isSubmitting}>
              {record ? 'Save changes' : `Create ${resource.singular}`}
            </Button>
            {record && resource.deactivatable && (
              <Button variant="outline" onClick={() => setConfirming(true)}>
                {action}
              </Button>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted">You can view this record but not change it.</p>
        )}
      </form>
      {record && resource.deactivatable && (
        <ConfirmDialog
          open={confirming}
          title={`${action} this ${resource.singular}?`}
          confirmLabel={`${action} ${resource.singular}`}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void run(() => saveRecord(resource.path, { isActive: !active }, record.id));
          }}
        >
          {active
            ? 'It stays on existing records but can no longer be chosen for new ones.'
            : 'It can be chosen for new records again.'}
        </ConfirmDialog>
      )}
    </Card>
  );
}

export function ResourceFormPage({ resource }: { resource: ResourceConfig }) {
  const { id } = useParams();
  const mayCreate = useCan(resource.create);
  const record = useQuery({
    queryKey: queryKeys.list('master', resource.path, { id }),
    queryFn: () => fetchRecord(resource.path, id!),
    enabled: id !== undefined,
    refetchOnMount: 'always',
  });

  return (
    <>
      <PageHeader
        title={id ? `${resource.singular} details` : `New ${resource.singular}`}
        description={resource.description}
      />
      {!id && !mayCreate ? (
        <ErrorState title="Access denied" description="Your role cannot add this record." />
      ) : record.isError ? (
        <ErrorState
          description={toApiError(record.error).message}
          onRetry={() => void record.refetch()}
        />
      ) : id && !record.data ? (
        <LoadingState label={`Loading ${resource.singular}`} />
      ) : (
        <ResourceForm
          key={`${resource.path}/${id ?? 'new'}`}
          resource={resource}
          {...(record.data && { record: record.data })}
        />
      )}
    </>
  );
}
