import type { RequestHandler, Response } from 'express';
import type { z } from 'zod';
import { AppError } from '../shared/errors/app-error.js';

interface RequestSchemas {
  body?: z.ZodType;
  params?: z.ZodType;
  query?: z.ZodType;
}

/**
 * Validates request input. Parsed values are stored in `res.locals.input`
 * because Express 5 exposes `req.query` as read-only.
 */
export function validate(schemas: RequestSchemas): RequestHandler {
  return (req, res, next) => {
    const input: Record<string, unknown> = {};
    const issues: { field: string; message: string }[] = [];

    for (const part of ['params', 'query', 'body'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part]);
      if (result.success) {
        input[part] = result.data;
        continue;
      }
      for (const issue of result.error.issues) {
        issues.push({ field: [part, ...issue.path].join('.'), message: issue.message });
      }
    }

    if (issues.length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', issues);
    }
    res.locals.input = input;
    next();
  };
}

export function validatedInput<T>(res: Response): T {
  // The route's schemas determine T; `validate` has already enforced them.
  return res.locals.input as T;
}
