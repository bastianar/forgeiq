import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { DataTable, Pagination } from '@/components/data-display/data-table';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { controlClass } from '@/components/ui/field';
import { fetchUsers, type User } from '@/features/users/services/users-api';
import { useFilters } from '@/hooks/use-filters';
import { queryKeys } from '@/lib/query-keys';
import { toApiError } from '@/services/api-client';

export function Component() {
  const filters = useFilters();
  const search = filters.get('search');
  const status = filters.get('status');
  const params = { page: filters.page, ...(search && { search }), ...(status && { status }) };
  const users = useQuery({
    queryKey: queryKeys.list('users', 'list', params),
    queryFn: () => fetchUsers(params),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="Users" description="Accounts and their roles." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">
          Search
          <input
            type="search"
            className={controlClass}
            value={search}
            placeholder="Name or email"
            onChange={(event) => filters.setFilter('search', event.target.value)}
          />
        </label>
        <label className="text-sm font-medium">
          Status
          <select
            className={controlClass}
            value={status}
            onChange={(event) => filters.setFilter('status', event.target.value)}
          >
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </label>
        {filters.active && (
          <Button variant="ghost" onClick={filters.reset}>
            Reset filters
          </Button>
        )}
        <Link
          to="/users/new"
          className="ml-auto inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          New user
        </Link>
      </div>

      {users.isPending ? (
        <LoadingState label="Loading users" />
      ) : users.isError ? (
        <ErrorState
          description={toApiError(users.error).message}
          onRetry={() => void users.refetch()}
        />
      ) : users.data.data.length === 0 ? (
        <EmptyState title="No users found" description="No account matches these filters." />
      ) : (
        <>
          <DataTable<User>
            caption="Users"
            rows={users.data.data}
            rowKey={(user) => user.id}
            columns={[
              {
                header: 'Name',
                cell: (user) => (
                  <Link to={`/users/${user.id}`} className="font-medium text-primary underline">
                    {user.fullName}
                  </Link>
                ),
              },
              { header: 'Email', cell: (user) => user.email },
              { header: 'Roles', cell: (user) => user.roles.map((role) => role.name).join(', ') },
              { header: 'Status', cell: (user) => (user.isActive ? 'Active' : 'Inactive') },
            ]}
          />
          <Pagination
            meta={users.data.meta}
            onPage={(page) => filters.setFilter('page', String(page))}
          />
        </>
      )}
    </>
  );
}
