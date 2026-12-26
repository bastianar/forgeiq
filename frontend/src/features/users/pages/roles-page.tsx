import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FormError, SuccessMessage } from '@/components/feedback/form-message';
import { ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { controlClass } from '@/components/ui/field';
import { reloadProfile } from '@/features/auth/services/session';
import { fetchRoles, setRolePermissions, type Role } from '@/features/users/services/users-api';
import { queryKeys } from '@/lib/query-keys';
import { toApiError } from '@/services/api-client';

const SUPER_ADMIN = 'Super Admin';

function PermissionEditor({ role, catalogue }: { role: Role; catalogue: string[] }) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState(() => new Set(role.permissions));
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const locked = role.name === SUPER_ADMIN;
  const modules = new Map<string, string[]>();
  for (const key of catalogue) {
    const module = key.split('.')[0] ?? key;
    modules.set(module, [...(modules.get(module) ?? []), key]);
  }

  function toggle(key: string) {
    setSaved(false);
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  async function save() {
    setConfirming(false);
    setFailure(null);
    try {
      await setRolePermissions(role.id, [...selected]);
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('users') });
      // The signed-in user may hold this role.
      await reloadProfile();
      setSaved(true);
    } catch (error) {
      setFailure(error);
    }
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold">{role.name}</h2>
      <p className="mt-1 text-sm text-muted">
        {locked ? 'Super Admin always has every permission.' : role.description}
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[...modules].map(([module, keys]) => (
          <fieldset key={module}>
            <legend className="text-sm font-semibold capitalize">{module}</legend>
            {keys.map((key) => (
              <label key={key} className="flex min-h-8 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selected.has(key)}
                  disabled={locked}
                  onChange={() => toggle(key)}
                />
                {key}
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      {!locked && (
        <div className="mt-4 space-y-3">
          <FormError error={failure} />
          <SuccessMessage show={saved}>Permissions saved</SuccessMessage>
          <Button onClick={() => setConfirming(true)}>Save permissions</Button>
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        title={`Change permissions for ${role.name}?`}
        confirmLabel="Change permissions"
        onCancel={() => setConfirming(false)}
        onConfirm={() => void save()}
      >
        The change applies to everyone with this role from their next request.
      </ConfirmDialog>
    </Card>
  );
}

export function Component() {
  const roles = useQuery({
    queryKey: queryKeys.list('users', 'roles'),
    queryFn: fetchRoles,
    refetchOnMount: 'always',
  });
  const [roleId, setRoleId] = useState('');
  const role = roles.data?.find((candidate) => candidate.id === roleId) ?? roles.data?.[0];
  // Super Admin holds every key, so it doubles as the permission catalogue.
  const catalogue = roles.data?.find((candidate) => candidate.name === SUPER_ADMIN)?.permissions;

  return (
    <>
      <PageHeader title="Roles" description="The permissions each role grants." />
      {roles.isError ? (
        <ErrorState
          description={toApiError(roles.error).message}
          onRetry={() => void roles.refetch()}
        />
      ) : !roles.data || !role || !catalogue ? (
        <LoadingState label="Loading roles" />
      ) : (
        <div className="space-y-4">
          <label className="block max-w-xs text-sm font-medium">
            Role
            <select
              className={controlClass}
              value={role.id}
              onChange={(event) => setRoleId(event.target.value)}
            >
              {roles.data.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </label>
          {/* Resets the checkboxes when the stored permissions change. */}
          <PermissionEditor
            key={`${role.id}:${role.permissions.join()}`}
            role={role}
            catalogue={catalogue}
          />
        </div>
      )}
    </>
  );
}
