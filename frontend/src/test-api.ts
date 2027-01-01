import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { http } from '@/services/api-client';
import type { CurrentUser } from '@/stores/auth-store';

type Reply = { status?: number; data?: unknown; meta?: unknown; code?: string; message?: string };
type Handler = (request: InternalAxiosRequestConfig) => Reply;

export const adminUser: CurrentUser = {
  id: 'u1',
  fullName: 'Ada Admin',
  email: 'ada@example.com',
  roles: ['Super Admin'],
  permissions: ['dashboard.read', 'users.manage', 'audit.read'],
};

export const session = (user: CurrentUser = adminUser, accessToken = 'token-1') => ({
  data: { user, accessToken },
});

export const failure = (status: number, message = 'Failed', code = 'ERROR'): Reply => ({
  status,
  message,
  code,
});

/**
 * Replaces the network with handlers keyed by "METHOD /path". By default the
 * user has a valid session.
 */
export function fakeApi(handlers: Record<string, Handler> = {}) {
  const calls: { key: string; request: InternalAxiosRequestConfig }[] = [];
  const all: Record<string, Handler> = {
    'GET /auth/csrf': () => ({ data: { csrfToken: 'csrf-1' } }),
    'POST /auth/refresh': () => session(),
    // The landing page; without these its error states add alerts of their own.
    'GET /dashboard/summary': () => ({
      data: { period: { from: '2026-03-01', to: '2026-03-30' }, sections: {} },
    }),
    'GET /dashboard/recent-activities': () => ({ data: [] }),
    ...handlers,
  };

  http.defaults.adapter = (request) => {
    const key = `${request.method!.toUpperCase()} ${request.url}`;
    calls.push({ key, request });
    const reply = all[key]?.(request) ?? failure(404, 'No handler');
    const status = reply.status ?? 200;
    const data =
      status < 400
        ? { success: true, message: 'ok', data: reply.data, meta: reply.meta }
        : { success: false, message: reply.message, error: { code: reply.code, details: null } };
    const response = { data, status, statusText: '', headers: {}, config: request };
    return status < 400
      ? Promise.resolve(response)
      : Promise.reject(new AxiosError('failed', undefined, request, null, response));
  };

  return { calls, count: (key: string) => calls.filter((call) => call.key === key).length };
}
