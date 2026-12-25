import { z } from 'zod';
import type { PaginatedEnvelope } from '../types/api.js';
import type { Response } from 'express';

export const paginationShape = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export function sendPage<T>(
  res: Response,
  data: T[],
  page: { page: number; limit: number; totalRecords: number },
  message: string,
): void {
  const body: PaginatedEnvelope<T> = {
    success: true,
    message,
    data,
    meta: { ...page, totalPages: Math.ceil(page.totalRecords / page.limit) },
  };
  res.json(body);
}
