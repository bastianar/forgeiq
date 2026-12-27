import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { routes } from '@/routes/routes';
import { apiRequest } from '@/services/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { adminUser, failure, fakeApi, session } from '@/test-api';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const sidebar = () => within(screen.getAllByRole('navigation', { name: 'Main' })[0]!);

describe('signing in', () => {
  it('sends anonymous visitors to the login page and back afterwards', async () => {
    fakeApi({
      'POST /auth/refresh': () => failure(401),
      'POST /auth/login': () => session(),
    });
    const router = renderAt('/settings');
    await heading('Sign in to ForgeIQ');

    type(/^Email/, 'ada@example.com');
    type(/^Password/, 'a-long-password');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await heading('Settings');
    expect(router.state.location.pathname).toBe('/settings');
    expect(JSON.stringify([localStorage, sessionStorage])).not.toContain('token-1');
  });

  it('validates the form and shows the server message', async () => {
    const api = fakeApi({
      'POST /auth/refresh': () => failure(401),
      'POST /auth/login': () => failure(401, 'Invalid email or password'),
    });
    renderAt('/login');
    await useSettledSession();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your email')).toBeDefined();
    expect(api.count('POST /auth/login')).toBe(0);

    type(/^Email/, 'ada@example.com');
    type(/^Password/, 'wrong');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Invalid email or password');
  });

  async function useSettledSession() {
    await screen.findByRole('button', { name: 'Sign in' });
  }
});

describe('session', () => {
  it('is restored with the CSRF token on load', async () => {
    const api = fakeApi();
    renderAt('/');

    await heading('Dashboard');
    const refresh = api.calls.find((call) => call.key === 'POST /auth/refresh')!;
    expect(refresh.request.headers.get('X-CSRF-Token')).toBe('csrf-1');
  });

  it('offers a retry when the server is unreachable', async () => {
    fakeApi({ 'POST /auth/refresh': () => failure(500) });
    renderAt('/');

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeDefined();
  });

  it('refreshes once for several expired requests and repeats them', async () => {
    let token = 'token-1';
    const api = fakeApi({
      'POST /auth/refresh': () => session(adminUser, (token = 'token-2')),
      'GET /thing': (request) =>
        request.headers.get('Authorization') === 'Bearer token-2' ? { data: 'ok' } : failure(401),
    });
    useAuthStore.getState().signIn(adminUser, token);

    const results = await Promise.all([
      apiRequest({ url: '/thing' }),
      apiRequest({ url: '/thing' }),
    ]);

    expect(results).toEqual(['ok', 'ok']);
    expect(api.count('POST /auth/refresh')).toBe(1);
  });

  it('does not replay a request under an account that signed in elsewhere', async () => {
    const other = { ...adminUser, id: 'u9', fullName: 'Bob Other' };
    const api = fakeApi({
      'POST /auth/refresh': () => session(other, 'token-bob'),
      'PATCH /auth/me': () => failure(401),
    });
    useAuthStore.getState().signIn(adminUser, 'token-ada');

    await expect(apiRequest({ method: 'PATCH', url: '/auth/me' })).rejects.toBeDefined();

    expect(api.count('PATCH /auth/me')).toBe(1);
    expect(useAuthStore.getState().user?.id).toBe('u9');
  });

  it('returns to login with a notice when it can no longer be refreshed', async () => {
    let expired = false;
    fakeApi({
      'POST /auth/refresh': () => (expired ? failure(401) : session()),
      'GET /users': () => {
        expired = true;
        return failure(401);
      },
    });
    renderAt('/users');

    expect(await screen.findByText(/Your session ended/)).toBeDefined();
  });

  it('signs out through the API', async () => {
    const api = fakeApi({ 'POST /auth/logout': () => ({ data: null }) });
    renderAt('/');
    await heading('Dashboard');

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await heading('Sign in to ForgeIQ');
    expect(api.count('POST /auth/logout')).toBe(1);
  });

  it('does not send the next user to the previous page after signing out', async () => {
    fakeApi({
      'POST /auth/logout': () => ({ data: null }),
      'POST /auth/login': () => session(),
    });
    const router = renderAt('/users');
    await heading('Users');

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await heading('Sign in to ForgeIQ');
    type(/^Email/, 'ada@example.com');
    type(/^Password/, 'a-long-password');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await heading('Dashboard');
    expect(router.state.location.pathname).toBe('/');
  });

  it('stays signed in and says so when sign out fails', async () => {
    fakeApi({ 'POST /auth/logout': () => failure(500, 'Sign out failed') });
    renderAt('/');
    await heading('Dashboard');

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Sign out failed');
    expect(useAuthStore.getState().status).toBe('authenticated');
  });
});

describe('permissions in the interface', () => {
  it('shows administration links to administrators', async () => {
    fakeApi();
    renderAt('/');
    await heading('Dashboard');

    expect(sidebar().getByRole('link', { name: 'Users' })).toBeDefined();
  });

  it('hides them from others and denies the page', async () => {
    const staff = { ...adminUser, permissions: ['dashboard.read'] };
    const api = fakeApi({ 'POST /auth/refresh': () => session(staff) });
    renderAt('/users');

    await heading('Access denied');
    expect(sidebar().queryByRole('link', { name: 'Users' })).toBeNull();
    expect(api.count('GET /users')).toBe(0);
  });
});

describe('profile', () => {
  it('rejects a password confirmation that does not match', async () => {
    const api = fakeApi();
    renderAt('/settings');
    await heading('Settings');

    type(/^Current password/, 'old-password-value');
    type(/^New password/, 'new-password-value');
    type(/^Repeat new password/, 'something-different');
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText('The passwords do not match')).toBeDefined();
    await waitFor(() => expect(api.count('PATCH /auth/change-password')).toBe(0));
  });
});
