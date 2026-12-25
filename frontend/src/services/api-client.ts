import axios, { type AxiosRequestConfig } from 'axios';
import type { ErrorEnvelope, SuccessEnvelope } from '@/types/api';

/** A failed API call, normalized so the UI never inspects Axios internals. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    /** Undefined when no response was received. */
    readonly status?: number,
    readonly details: unknown = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    'success' in value &&
    value.success === false &&
    'error' in value
  );
}

export function toApiError(error: unknown): ApiError {
  if (!axios.isAxiosError(error)) return new ApiError('Unexpected error', 'UNKNOWN_ERROR');
  const { response } = error;
  if (!response) return new ApiError('Unable to reach the server', 'NETWORK_ERROR');
  if (isErrorEnvelope(response.data)) {
    const { message, error: body } = response.data;
    return new ApiError(message, body.code, response.status, body.details);
  }
  return new ApiError('Unexpected server response', 'UNKNOWN_ERROR', response.status);
}

export const http = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL ?? '/api/v1',
  timeout: 15_000,
});

/** Performs a request and unwraps the success envelope. */
export async function apiRequest<T>(config: AxiosRequestConfig): Promise<T> {
  try {
    const response = await http.request<SuccessEnvelope<T>>(config);
    return response.data.data;
  } catch (error) {
    throw toApiError(error);
  }
}
