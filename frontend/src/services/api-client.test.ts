import { AxiosError, type AxiosAdapter } from 'axios';
import { afterEach, expect, it } from 'vitest';
import { shouldRetry } from '@/lib/query-client';
import { ApiError, apiRequest, http } from '@/services/api-client';

const defaultAdapter = http.defaults.adapter;
afterEach(() => {
  http.defaults.adapter = defaultAdapter;
});

function respond(status: number, data: unknown): AxiosAdapter {
  return (config) => {
    const response = { data, status, statusText: '', headers: {}, config };
    return status < 400
      ? Promise.resolve(response)
      : Promise.reject(new AxiosError('failed', undefined, config, null, response));
  };
}

it('unwraps the success envelope', async () => {
  http.defaults.adapter = respond(200, { success: true, message: 'ok', data: { id: 1 } });

  await expect(apiRequest({ url: '/x' })).resolves.toEqual({ id: 1 });
});

it('normalizes the error envelope', async () => {
  http.defaults.adapter = respond(403, {
    success: false,
    message: 'Not allowed',
    error: { code: 'FORBIDDEN', details: null },
  });

  await expect(apiRequest({ url: '/x' })).rejects.toMatchObject({
    message: 'Not allowed',
    code: 'FORBIDDEN',
    status: 403,
  });
});

it('reports network failures', async () => {
  http.defaults.adapter = (config) => Promise.reject(new AxiosError('down', 'ERR', config));

  await expect(apiRequest({ url: '/x' })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
});

it('does not retry client errors', () => {
  expect(shouldRetry(0, new ApiError('no', 'FORBIDDEN', 403))).toBe(false);
  expect(shouldRetry(0, new ApiError('down', 'NETWORK_ERROR'))).toBe(true);
  expect(shouldRetry(2, new ApiError('down', 'NETWORK_ERROR'))).toBe(false);
});
