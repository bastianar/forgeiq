import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { DataTable, Pagination } from '@/components/data-display/data-table';
import { FormError, SuccessMessage } from '@/components/feedback/form-message';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { controlClass, Field, SelectField } from '@/components/ui/field';
import {
  fetchPage,
  LOOKUPS,
  saveRecord,
  useLookup,
  withCurrent,
  type Option,
} from '@/features/master-data/services/api';
import { useFilters } from '@/hooks/use-filters';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest, toApiError } from '@/services/api-client';
import { useCan } from '@/stores/auth-store';

const PATH = '/employee-shift-assignments';

interface Assignment {
  id: string;
  workDate: string;
  employee: { id: string; employeeNumber: string; fullName: string };
  shift: { id: string; name: string };
}

const schema = z.object({
  employeeId: z.string().min(1, 'Choose an employee'),
  shiftId: z.string().min(1, 'Choose a shift'),
  workDate: z.string().min(1, 'Choose a date'),
});

const choices = (options: Option[]) => [
  <option key="" value="">
    Choose…
  </option>,
  ...options.map((option) => (
    <option key={option.value} value={option.value}>
      {option.label}
    </option>
  )),
];

/** Assigns a shift, or changes the date and shift of the assignment being edited. */
function AssignmentForm({
  editing,
  onDone,
  onSaved,
}: {
  editing: Assignment | null;
  onDone: () => void;
  onSaved: () => Promise<void>;
}) {
  const employees = useLookup(LOOKUPS.employees, !editing);
  const shifts = useLookup(LOOKUPS.shifts);
  const [failure, setFailure] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      employeeId: editing?.employee.id ?? '',
      shiftId: editing?.shift.id ?? '',
      workDate: editing?.workDate ?? '',
    },
  });
  const failed = employees.error ?? shifts.error;

  const submit = handleSubmit(async ({ employeeId, shiftId, workDate }) => {
    setFailure(null);
    setSaved(false);
    try {
      await saveRecord(
        PATH,
        editing ? { shiftId, workDate } : { employeeId, shiftId, workDate },
        editing?.id,
      );
      await onSaved();
      setSaved(true);
      if (editing) onDone();
    } catch (error) {
      setFailure(error);
    }
  });

  if (failed) return <ErrorState description={toApiError(failed).message} />;
  if (!shifts.data || (!editing && !employees.data)) return <LoadingState label="Loading form" />;

  const shiftOptions = withCurrent(
    shifts.data,
    editing ? { value: editing.shift.id, label: editing.shift.name } : undefined,
  );

  return (
    <Card className="mb-6">
      <h2 className="mb-3 text-lg font-semibold">
        {editing ? `Change shift for ${editing.employee.fullName}` : 'Assign a shift'}
      </h2>
      <form
        noValidate
        onSubmit={(event) => void submit(event)}
        className="grid items-start gap-3 sm:grid-cols-3"
      >
        {!editing && (
          <SelectField
            label="Employee"
            required
            error={errors.employeeId?.message}
            {...register('employeeId')}
          >
            {choices(employees.data!)}
          </SelectField>
        )}
        <SelectField
          label="Shift"
          required
          error={errors.shiftId?.message}
          {...register('shiftId')}
        >
          {choices(shiftOptions)}
        </SelectField>
        <Field
          label="Work date"
          type="date"
          required
          error={errors.workDate?.message}
          {...register('workDate')}
        />
        <div className="space-y-2 sm:col-span-3">
          <FormError error={failure} />
          <SuccessMessage show={saved}>Shift assigned</SuccessMessage>
          <div className="flex gap-2">
            <Button type="submit" disabled={isSubmitting}>
              {editing ? 'Save changes' : 'Assign shift'}
            </Button>
            {editing && (
              <Button variant="outline" onClick={onDone}>
                Cancel
              </Button>
            )}
          </div>
        </div>
      </form>
    </Card>
  );
}

export function Component() {
  const filters = useFilters();
  const queryClient = useQueryClient();
  const mayWrite = useCan('employees.manage');
  const shifts = useLookup(LOOKUPS.shifts);
  const [editing, setEditing] = useState<Assignment | null>(null);
  const [removing, setRemoving] = useState<Assignment | null>(null);
  const [failure, setFailure] = useState<unknown>(null);

  const params: Record<string, string | number> = { page: filters.page };
  for (const name of ['search', 'shiftId', 'dateFrom', 'dateTo']) {
    if (filters.get(name)) params[name] = filters.get(name);
  }
  const assignments = useQuery({
    queryKey: queryKeys.list('master', PATH, params),
    queryFn: () => fetchPage<Assignment>(PATH, params),
    placeholderData: keepPreviousData,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.all('master') });

  async function remove(assignment: Assignment) {
    setFailure(null);
    try {
      await apiRequest({ method: 'DELETE', url: `${PATH}/${assignment.id}` });
      if (editing?.id === assignment.id) setEditing(null);
      await refresh();
    } catch (error) {
      setFailure(error);
    }
  }

  return (
    <>
      <PageHeader title="Shift assignments" description="One shift per employee per work date." />
      {mayWrite && (
        <AssignmentForm
          key={editing?.id ?? 'new'}
          editing={editing}
          onDone={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">
          Search
          <input
            type="search"
            className={controlClass}
            placeholder="Employee name or number"
            maxLength={100}
            value={filters.get('search')}
            onChange={(event) => filters.setFilter('search', event.target.value)}
          />
        </label>
        <label className="text-sm font-medium">
          Filter by shift
          <select
            className={controlClass}
            value={filters.get('shiftId')}
            onChange={(event) => filters.setFilter('shiftId', event.target.value)}
          >
            <option value="">All</option>
            {shifts.data?.map((shift) => (
              <option key={shift.value} value={shift.value}>
                {shift.label}
              </option>
            ))}
          </select>
        </label>
        {(['dateFrom', 'dateTo'] as const).map((name) => (
          <label key={name} className="text-sm font-medium">
            {name === 'dateFrom' ? 'From' : 'To'}
            <input
              type="date"
              className={controlClass}
              value={filters.get(name)}
              onChange={(event) => filters.setFilter(name, event.target.value)}
            />
          </label>
        ))}
        {filters.active && (
          <Button variant="ghost" onClick={filters.reset}>
            Reset filters
          </Button>
        )}
      </div>
      <FormError error={failure} />

      {assignments.isPending ? (
        <LoadingState label="Loading shift assignments" />
      ) : assignments.isError ? (
        <ErrorState
          description={toApiError(assignments.error).message}
          onRetry={() => void assignments.refetch()}
        />
      ) : assignments.data.data.length === 0 ? (
        <EmptyState title="No assignments" description="No shift assignment matches." />
      ) : (
        <>
          <DataTable<Assignment>
            caption="Shift assignments"
            rows={assignments.data.data}
            rowKey={(row) => row.id}
            columns={[
              { header: 'Work date', cell: (row) => row.workDate },
              {
                header: 'Employee',
                cell: (row) => `${row.employee.employeeNumber} · ${row.employee.fullName}`,
              },
              { header: 'Shift', cell: (row) => row.shift.name },
              ...(mayWrite
                ? [
                    {
                      header: 'Actions',
                      cell: (row: Assignment) => (
                        <div className="flex gap-2">
                          <Button variant="outline" onClick={() => setEditing(row)}>
                            Edit
                          </Button>
                          <Button variant="ghost" onClick={() => setRemoving(row)}>
                            Remove
                          </Button>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
          <Pagination
            meta={assignments.data.meta}
            onPage={(page) => filters.setFilter('page', String(page))}
          />
        </>
      )}
      <ConfirmDialog
        open={removing !== null}
        title="Remove this assignment?"
        confirmLabel="Remove assignment"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          setRemoving(null);
          if (target) void remove(target);
        }}
      >
        {removing && `${removing.employee.fullName}, ${removing.shift.name}, ${removing.workDate}.`}
      </ConfirmDialog>
    </>
  );
}
