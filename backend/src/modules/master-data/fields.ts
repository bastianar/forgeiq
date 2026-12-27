import { z } from 'zod';
import { paginationShape } from '../../shared/utils/pagination.js';

/** PostgreSQL ignores UUID case, so comparisons in code must too. */
export const id = z.uuid().transform((value) => value.toLowerCase());

export const text = (max: number) => z.string().trim().min(1).max(max);

/** Business codes are stored upper-case so that `mat-1` and `MAT-1` cannot both exist. */
export const code = text(40)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'Use letters, digits, and . _ / -')
  .transform((value) => value.toUpperCase());

/** Empty strings clear the column. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => value || null)
    .optional();

export const optionalEmail = z
  .union([z.literal(''), z.string().trim().toLowerCase().pipe(z.email().max(254))])
  .nullable()
  .transform((value) => value || null)
  .optional();

/** An exact non-negative decimal that fits DECIMAL(integerDigits + scale, scale). */
export function decimal(integerDigits: number, scale: number, options: { positive?: true } = {}) {
  const pattern = new RegExp(`^\\d{1,${integerDigits}}(\\.\\d{1,${scale}})?$`);
  return z
    .union([z.string().trim(), z.number()])
    .transform(String)
    .refine(
      (value) => pattern.test(value),
      `Must be a number with at most ${integerDigits} whole and ${scale} decimal digits`,
    )
    .refine((value) => !options.positive || Number(value) > 0, 'Must be greater than zero');
}

/** `YYYY-MM-DD` to the midnight UTC value Prisma uses for DATE columns. */
export const date = z.iso
  .date()
  // PostgreSQL has no year 0, and earlier dates are always typing mistakes here.
  .refine((value) => value >= '1900-01-01', 'Date must be 1900-01-01 or later')
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

/** `HH:MM` to the value Prisma uses for TIME columns. */
export const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use the 24-hour HH:MM format')
  .transform((value) => new Date(`1970-01-01T${value}:00.000Z`));

export const toDate = (value: Date) => value.toISOString().slice(0, 10);
export const toTime = (value: Date) => value.toISOString().slice(11, 16);

export const listShape = {
  ...paginationShape,
  search: z.string().trim().max(100).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
};

export const activeFilter = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();

export const nonEmpty = (body: object) => Object.keys(body).length > 0;
