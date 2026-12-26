import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { routes } from '@/routes/routes';
import { fakeApi } from '@/test-api';

const roles = [
  {
    id: 'r1',
    name: 'Super Admin',
    description: 'All',
    permissions: ['audit.read', 'users.manage'],
  },
  { id: 'r2', name: 'Executive', description: 'Oversight', permissions: [] },
];
const user = {
  id: 'u2',
  fullName: 'Dewi Lestari',
  email: 'dewi@example.com',
  isActive: true,
  lastLoginAt: null,
  roles: [{ id: 'r2', name: 'Executive' }],
};
const meta = { page: 1, limit: 20, totalRecords: 1, totalPages: 1 };

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

describe('users', () => {
  it('lists users and sends the search term', async () => {
    const api = fakeApi({ 'GET /users': () => ({ data: [user], meta }) });
    renderAt('/users');
    expect(await screen.findByRole('link', { name: 'Dewi Lestari' })).toBeDefined();

    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'dew' } });

    await waitFor(() =>
      expect(api.calls.at(-1)!.request.params).toEqual({ page: 1, search: 'dew' }),
    );
  });

  it('requires valid input before creating', async () => {
    const api = fakeApi({ 'GET /roles': () => ({ data: roles }) });
    renderAt('/users/new');

    fireEvent.click(await screen.findByRole('button', { name: 'Create user' }));

    expect(await screen.findByText('Choose at least one role')).toBeDefined();
    expect(screen.getByText('Use at least 12 characters')).toBeDefined();
    expect(api.count('POST /users')).toBe(0);
  });

  it('sends only the fields that were edited', async () => {
    const api = fakeApi({
      'GET /roles': () => ({ data: roles }),
      'GET /users/u2': () => ({ data: user }),
      'PATCH /users/u2': () => ({ data: user }),
    });
    renderAt('/users/u2');

    fireEvent.change(await screen.findByLabelText(/^Full name/), { target: { value: 'Dewi L' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(api.count('PATCH /users/u2')).toBe(1));
    expect(api.calls.find((c) => c.key === 'PATCH /users/u2')!.request.data).toBe(
      '{"fullName":"Dewi L"}',
    );
  });

  it('asks before deactivating', async () => {
    const api = fakeApi({
      'GET /roles': () => ({ data: roles }),
      'GET /users/u2': () => ({ data: user }),
      'PATCH /users/u2': () => ({ data: { ...user, isActive: false } }),
    });
    renderAt('/users/u2');
    fireEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
    expect(api.count('PATCH /users/u2')).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate user' }));

    await waitFor(() => expect(api.count('PATCH /users/u2')).toBe(1));
    expect(api.calls.find((c) => c.key === 'PATCH /users/u2')!.request.data).toBe(
      '{"isActive":false}',
    );
  });
});

describe('roles', () => {
  it('keeps Super Admin read only and confirms other changes', async () => {
    const api = fakeApi({
      'GET /roles': () => ({ data: roles }),
      'PATCH /roles/r2/permissions': () => ({ data: roles[1] }),
      'GET /auth/me': () => ({ data: { id: 'u1', permissions: ['users.manage'], roles: [] } }),
    });
    renderAt('/roles');
    const box = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'audit.read' });
    expect(box.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save permissions' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'r2' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'audit.read' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save permissions' }));
    expect(api.count('PATCH /roles/r2/permissions')).toBe(0);
    fireEvent.click(
      within(screen.getByRole('dialog', { name: /Change permissions for Executive/ })).getByRole(
        'button',
        { name: 'Change permissions' },
      ),
    );

    await waitFor(() => expect(api.count('PATCH /roles/r2/permissions')).toBe(1));
  });
});

describe('audit log', () => {
  it('shows entries', async () => {
    fakeApi({
      'GET /audit-logs': () => ({
        data: [
          {
            id: 'a1',
            action: 'USER_CREATED',
            module: 'users',
            entityType: 'user',
            previousValue: null,
            newValue: { email: 'dewi@example.com' },
            ipAddress: '127.0.0.1',
            createdAt: '2026-12-25T00:00:00.000Z',
            user: { fullName: 'Ada', email: 'ada@example.com' },
          },
        ],
        meta,
      }),
    });
    renderAt('/audit-logs');

    expect(await screen.findByText('USER_CREATED')).toBeDefined();
    expect(screen.getByText(/07:00:00/)).toBeDefined();
  });
});
