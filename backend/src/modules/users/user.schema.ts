import { z } from 'zod';
import { PERMISSIONS } from '../../shared/constants/permissions.js';
import { paginationShape } from '../../shared/utils/pagination.js';
import { newPasswordSchema } from '../../shared/utils/password.js';

const unique = (values: string[]) => new Set(values).size === values.length;

const fullName = z.string().trim().min(1).max(120);
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
/** PostgreSQL ignores UUID case, so comparisons in code must too. */
const id = z.uuid().transform((value) => value.toLowerCase());
const roleIds = z.array(id).min(1).max(20).refine(unique, 'Roles must be unique');

export const idParams = z.object({ id });

export const listUsersSchema = z.strictObject({
  ...paginationShape,
  search: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  sortBy: z.enum(['fullName', 'email', 'createdAt']).default('fullName'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

export const createUserSchema = z.strictObject({
  fullName,
  email,
  password: newPasswordSchema,
  roleIds,
  employeeId: id.nullable().optional(),
});

export const updateUserSchema = z
  .strictObject({ fullName, email, isActive: z.boolean(), roleIds, employeeId: id.nullable() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to update');

export const rolePermissionsSchema = z.strictObject({
  permissionKeys: z.array(z.enum(PERMISSIONS)).refine(unique, 'Permissions must be unique'),
});

export type ListUsers = z.infer<typeof listUsersSchema>;
export type CreateUser = z.infer<typeof createUserSchema>;
export type UpdateUser = z.infer<typeof updateUserSchema>;
