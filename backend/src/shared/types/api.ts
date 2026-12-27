/** Response envelopes from API_SPECIFICATION.md section 1. */
export interface SuccessEnvelope<T> {
  success: true;
  message: string;
  data: T;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  totalRecords: number;
  totalPages: number;
}

export interface PaginatedEnvelope<T> extends SuccessEnvelope<T[]> {
  meta: PaginationMeta;
}

export interface ErrorEnvelope {
  success: false;
  message: string;
  error: { code: ErrorCode; details: unknown };
}

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'INVALID_CREDENTIALS'
  | 'FORBIDDEN'
  | 'RESOURCE_NOT_FOUND'
  | 'INSUFFICIENT_STOCK'
  | 'DUPLICATE_RESOURCE'
  | 'INVALID_STATUS_TRANSITION'
  | 'PRODUCTION_ORDER_CONFLICT'
  | 'PURCHASE_ORDER_LIMIT_EXCEEDED'
  | 'QUALITY_QUANTITY_MISMATCH'
  | 'INVENTORY_STATUS_CONFLICT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'RATE_LIMIT_EXCEEDED'
  | 'INTERNAL_SERVER_ERROR'
  | 'AI_SERVICE_UNAVAILABLE';
