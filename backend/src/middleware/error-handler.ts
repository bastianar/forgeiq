import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../shared/errors/app-error.js';
import type { ErrorEnvelope } from '../shared/types/api.js';

export const notFoundHandler: RequestHandler = () => {
  throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
};

/** Errors raised by Express body parsing carry a 4xx `status`. */
function clientErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  const { status } = error;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const status = clientErrorStatus(error);
  if (status) return new AppError(status, 'VALIDATION_ERROR', 'Invalid request');
  return new AppError(500, 'INTERNAL_SERVER_ERROR', 'An unexpected error occurred');
}

export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const appError = toAppError(error);
  // Unexpected failures are logged in full; the client only sees a generic message.
  if (appError.status >= 500) req.log.error({ err: error }, 'Request failed');

  const body: ErrorEnvelope = {
    success: false,
    message: appError.message,
    error: { code: appError.code, details: appError.details },
  };
  res.status(appError.status).json(body);
};
