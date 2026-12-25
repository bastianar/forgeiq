import type { ErrorCode } from '../types/api.js';

/** An expected failure whose message and details are safe to return to clients. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details: unknown = null,
  ) {
    super(message);
    this.name = 'AppError';
  }
}
