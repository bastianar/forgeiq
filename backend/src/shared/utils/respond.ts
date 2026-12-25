import type { Response } from 'express';
import type { SuccessEnvelope } from '../types/api.js';

export function sendSuccess<T>(res: Response, data: T, message: string, status = 200): void {
  const body: SuccessEnvelope<T> = { success: true, message, data };
  res.status(status).json(body);
}
