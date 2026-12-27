import { Router } from 'express';
import type { z } from 'zod';
import type { Env } from '../../config/env.js';
import { authenticate, currentUser, requirePermission } from '../../middleware/authenticate.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { Database } from '../../shared/db/prisma.js';
import { sendPage } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import {
  createUserSchema,
  idParams,
  listUsersSchema,
  rolePermissionsSchema,
  updateUserSchema,
  type CreateUser,
  type ListUsers,
  type UpdateUser,
} from './user.schema.js';
import * as service from './user.service.js';

type Id = z.infer<typeof idParams>;

export function userRouter(db: Database, env: Env): Router {
  const router = Router();
  const guard = [
    authenticate(db, env.JWT_ACCESS_SECRET),
    requirePermission('users.manage'),
  ] as const;

  router.get('/users', ...guard, validate({ query: listUsersSchema }), async (_req, res) => {
    const { query } = validatedInput<{ query: ListUsers }>(res);
    const { users, totalRecords } = await service.listUsers(db, query);
    const { page, limit } = query;
    sendPage(res, users, { page, limit, totalRecords }, 'Users retrieved');
  });

  router.post('/users', ...guard, validate({ body: createUserSchema }), async (req, res) => {
    const { body } = validatedInput<{ body: CreateUser }>(res);
    const user = await service.createUser(db, req, currentUser(res), body);
    sendSuccess(res, user, 'User created', 201);
  });

  router.get('/users/:id', ...guard, validate({ params: idParams }), async (_req, res) => {
    const { params } = validatedInput<{ params: Id }>(res);
    sendSuccess(res, await service.getUser(db, params.id), 'User retrieved');
  });

  router.patch(
    '/users/:id',
    ...guard,
    validate({ params: idParams, body: updateUserSchema }),
    async (req, res) => {
      const { params, body } = validatedInput<{ params: Id; body: UpdateUser }>(res);
      const user = await service.updateUser(db, req, currentUser(res), params.id, body);
      sendSuccess(res, user, 'User updated');
    },
  );

  router.get('/roles', ...guard, async (_req, res) => {
    sendSuccess(res, await service.listRoles(db), 'Roles retrieved');
  });

  router.patch(
    '/roles/:id/permissions',
    ...guard,
    validate({ params: idParams, body: rolePermissionsSchema }),
    async (req, res) => {
      const { params, body } = validatedInput<{
        params: Id;
        body: z.infer<typeof rolePermissionsSchema>;
      }>(res);
      const actor = currentUser(res);
      const role = await service.setRolePermissions(db, req, actor, params.id, body.permissionKeys);
      sendSuccess(res, role, 'Role permissions updated');
    },
  );

  return router;
}
