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
  error: { code: string; details: unknown };
}
