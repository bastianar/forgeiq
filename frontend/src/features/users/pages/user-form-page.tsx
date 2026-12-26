import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { FormError, SuccessMessage } from '@/components/feedback/form-message';
import { ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import {
  createUser,
  fetchRoles,
  fetchUser,
  updateUser,
  type Role,
  type User,
} from '@/features/users/services/users-api';
import { queryKeys } from '@/lib/query-keys';
import { toApiError } from '@/services/api-client';
import { useCurrentUser } from '@/stores/auth-store';

const baseSchema = z.object({
  fullName: z.string().trim().min(1, 'Enter a name').max(120),
  email: z.email('Enter a valid email'),
  roleIds: z.array(z.string()).min(1, 'Choose at least one role'),
});
const createSchema = baseSchema.extend({
  password: z.string().min(12, 'Use at least 12 characters').max(128),
});
const editSchema = baseSchema.extend({ password: z.string() });

function UserForm({ user, roles }: { user?: User; roles: Role[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isSelf = useCurrentUser()?.id === user?.id;
  const [failure, setFailure] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm({
    resolver: zodResolver(user ? editSchema : createSchema),
    // Follows refetched data while keeping fields the administrator has edited.
    resetOptions: { keepDirtyValues: true },
    values: {
      fullName: user?.fullName ?? '',
      email: user?.email ?? '',
      roleIds: user?.roles.map((role) => role.id) ?? [],
      password: '',
    },
  });

  async function run(action: () => Promise<unknown>) {
    setFailure(null);
    setSaved(false);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('users') });
      setSaved(true);
    } catch (error) {
      setFailure(error);
    }
  }

  const submit = handleSubmit(({ password, roleIds, ...values }) =>
    run(async () => {
      if (!user) {
        const created = await createUser({ ...values, roleIds, password });
        void navigate(`/users/${created.id}`, { replace: true });
      } else {
        // Only edited fields are sent, so stale values cannot undo another change.
        const changes = {
          ...(dirtyFields.fullName && { fullName: values.fullName }),
          ...(dirtyFields.email && { email: values.email }),
          ...(dirtyFields.roleIds && !isSelf && { roleIds }),
        };
        if (Object.keys(changes).length > 0) await updateUser(user.id, changes);
      }
    }),
  );

  return (
    <Card className="max-w-xl">
      <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
        <Field
          label="Full name"
          required
          error={errors.fullName?.message}
          {...register('fullName')}
        />
        <Field
          label="Email"
          type="email"
          required
          autoComplete="off"
          error={errors.email?.message}
          {...register('email')}
        />
        {!user && (
          <Field
            label="Initial password"
            type="password"
            required
            autoComplete="new-password"
            hint="At least 12 characters. Ask the user to change it after signing in."
            error={errors.password?.message}
            {...register('password')}
          />
        )}
        <fieldset aria-describedby="roles-note">
          <legend className="text-sm font-medium">Roles *</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {roles.map((role) => (
              <label key={role.id} className="flex min-h-8 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  value={role.id}
                  aria-disabled={isSelf}
                  onClick={isSelf ? (event) => event.preventDefault() : undefined}
                  {...register('roleIds')}
                />
                {role.name}
              </label>
            ))}
          </div>
          <p id="roles-note" className="mt-1 text-sm text-danger">
            {errors.roleIds?.message}
          </p>
          {isSelf && <p className="text-sm text-muted">You cannot change your own roles.</p>}
        </fieldset>
        <FormError error={failure} />
        <SuccessMessage show={saved}>Changes saved</SuccessMessage>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={isSubmitting}>
            {user ? 'Save changes' : 'Create user'}
          </Button>
          {user && !isSelf && (
            <Button variant="outline" onClick={() => setConfirming(true)}>
              {user.isActive ? 'Deactivate' : 'Activate'}
            </Button>
          )}
        </div>
      </form>
      {user && (
        <ConfirmDialog
          open={confirming}
          title={user.isActive ? 'Deactivate this user?' : 'Activate this user?'}
          confirmLabel={user.isActive ? 'Deactivate user' : 'Activate user'}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void run(() => updateUser(user.id, { isActive: !user.isActive }));
          }}
        >
          {user.isActive
            ? `${user.fullName} is signed out everywhere and cannot sign in until reactivated.`
            : `${user.fullName} can sign in again.`}
        </ConfirmDialog>
      )}
    </Card>
  );
}

export function Component() {
  const { id } = useParams();
  const roles = useQuery({ queryKey: queryKeys.list('users', 'roles'), queryFn: fetchRoles });
  const user = useQuery({
    queryKey: queryKeys.list('users', 'detail', { id }),
    queryFn: () => fetchUser(id!),
    enabled: id !== undefined,
    refetchOnMount: 'always',
  });
  const failed = roles.error ?? user.error;

  return (
    <>
      <PageHeader
        title={id ? 'Edit user' : 'New user'}
        description="A user receives the permissions of every assigned role."
      />
      {failed ? (
        <ErrorState
          description={toApiError(failed).message}
          onRetry={() => void Promise.all([roles.refetch(), id && user.refetch()])}
        />
      ) : !roles.data || (id && !user.data) ? (
        <LoadingState label="Loading user" />
      ) : (
        <UserForm key={id ?? 'new'} roles={roles.data} {...(user.data && { user: user.data })} />
      )}
    </>
  );
}
