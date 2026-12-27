import type { InternalAxiosRequestConfig } from 'axios';
import { apiRequest, http, toApiError } from '@/services/api-client';
import { useAuthStore, type CurrentUser } from '@/stores/auth-store';

interface Session {
  user: CurrentUser;
  accessToken: string;
}

const PUBLIC_PATHS = ['/auth/login', '/auth/refresh', '/auth/csrf'];

let csrfToken: string | null = null;
let refreshing: Promise<boolean> | null = null;

async function csrfHeaders() {
  csrfToken ??= (await apiRequest<{ csrfToken: string }>({ url: '/auth/csrf' })).csrfToken;
  return { 'X-CSRF-Token': csrfToken };
}

/** Sends a CSRF-protected request, fetching a fresh token once if it was rejected. */
async function withCsrf<T>(url: string, options: { retried?: boolean } = {}): Promise<T> {
  const post = async () =>
    apiRequest<T>({ ...options, method: 'POST', url, headers: await csrfHeaders() });
  try {
    return await post();
  } catch (error) {
    if (toApiError(error).status !== 403) throw error;
    csrfToken = null;
    return post();
  }
}

/** Serializes refreshes across tabs, because each refresh token works only once. */
function acrossTabs<T>(task: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  return locks ? (locks.request('forgeiq-refresh', task) as Promise<T>) : task();
}

async function renew(): Promise<void> {
  const session = await withCsrf<Session>('/auth/refresh');
  useAuthStore.getState().signIn(session.user, session.accessToken);
}

async function refresh(): Promise<boolean> {
  try {
    await acrossTabs(renew);
    return true;
  } catch (error) {
    if (toApiError(error).status === 401) return false;
    throw error;
  }
}

/** Concurrent callers share one refresh request. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= refresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Restores the session from the refresh cookie when the application loads. */
export async function restoreSession(): Promise<void> {
  try {
    if (!(await refreshSession())) useAuthStore.getState().signOut();
  } catch {
    useAuthStore.setState({ status: 'unavailable' });
  }
}

export async function login(email: string, password: string): Promise<void> {
  const session = await apiRequest<Session>({
    method: 'POST',
    url: '/auth/login',
    data: { email, password },
  });
  useAuthStore.getState().signIn(session.user, session.accessToken);
}

export async function logout(): Promise<void> {
  // Holding the refresh lock stops another tab rotating the token mid-logout.
  await acrossTabs(async () => {
    // `retried` keeps the interceptor from asking for the lock we already hold.
    const end = () => withCsrf<null>('/auth/logout', { retried: true });
    try {
      await end().catch(async (error: unknown) => {
        if (toApiError(error).status !== 401) throw error;
        await renew();
        await end();
      });
    } catch (error) {
      // 401 means there is no session left to revoke. Anything else is reported.
      if (toApiError(error).status !== 401) throw error;
    }
  });
  csrfToken = null;
  useAuthStore.getState().signOut('logout');
}

export async function changePassword(currentPassword: string, newPassword: string) {
  await apiRequest({
    method: 'PATCH',
    url: '/auth/change-password',
    data: { currentPassword, newPassword },
  });
  // The server ended every session, including this one.
  csrfToken = null;
  useAuthStore.getState().signOut('logout');
}

export async function reloadProfile(): Promise<void> {
  const user = await apiRequest<CurrentUser>({ url: '/auth/me' });
  useAuthStore.setState({ user });
}

export async function updateProfile(fullName: string): Promise<void> {
  await apiRequest({ method: 'PATCH', url: '/auth/me', data: { fullName } });
  await reloadProfile();
}

export function resetSessionCache(): void {
  csrfToken = null;
  refreshing = null;
}

type RetriableRequest = InternalAxiosRequestConfig & { retried?: boolean };

http.interceptors.request.use((config) => {
  const { accessToken } = useAuthStore.getState();
  if (accessToken) config.headers.set('Authorization', `Bearer ${accessToken}`);
  return config;
});

// An expired access token is renewed once, then the original request is repeated.
http.interceptors.response.use(undefined, async (error: unknown) => {
  const { status } = toApiError(error);
  const request = (error as { config?: RetriableRequest }).config;
  const signedIn = useAuthStore.getState().status === 'authenticated';
  if (status !== 401 || !request || request.retried || !signedIn) throw error;
  if (PUBLIC_PATHS.includes(request.url ?? '')) throw error;

  request.retried = true;
  const sender = useAuthStore.getState().user?.id;
  if (!(await refreshSession())) {
    useAuthStore.getState().signOut('expired');
    throw error;
  }
  // Another tab may have signed in as someone else; never replay across accounts.
  if (useAuthStore.getState().user?.id !== sender) throw error;
  return http.request(request);
});
