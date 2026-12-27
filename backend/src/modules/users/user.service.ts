import type { Request } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import { SUPER_ADMIN } from '../../shared/constants/permissions.js';
import { lockAdministration, lockUser } from '../../shared/db/locks.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { definedOnly } from '../../shared/utils/defined.js';
import { hashPassword } from '../../shared/utils/password.js';
import { recordAudit } from '../audit/audit.service.js';
import { revokeAllSessions } from '../auth/session.service.js';
import { requireUsable } from '../master-data/references.js';
import type { UserProfile } from './user-profile.js';
import type { CreateUser, ListUsers, UpdateUser } from './user.schema.js';

const userSelect = {
  id: true,
  fullName: true,
  email: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  employee: { select: { id: true, employeeNumber: true, fullName: true } },
  roles: { select: { role: { select: { id: true, name: true } } } },
} as const;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

const toDto = ({ roles, ...user }: UserRow) => ({
  ...user,
  roles: roles.map(({ role }) => role).sort((a, b) => a.name.localeCompare(b.name)),
});

const notFound = () => new AppError(404, 'RESOURCE_NOT_FOUND', 'User not found');
const forbidden = (message: string) => new AppError(403, 'FORBIDDEN', message);

/** Nobody may hand out, or take over, access they do not hold themselves. */
function assertHolds(actor: UserProfile, keys: string[], message: string): void {
  if (keys.some((key) => !actor.permissions.includes(key))) throw forbidden(message);
}

async function permissionsOfRoles(db: DbClient, roleIds: string[]): Promise<string[]> {
  const roles = await db.role.findMany({
    where: { id: { in: roleIds } },
    include: { permissions: { include: { permission: true } } },
  });
  if (roles.length !== roleIds.length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'One or more roles do not exist');
  }
  return roles.flatMap((role) => role.permissions.map(({ permission }) => permission.key));
}

/** Callers hold the administration lock, so the uniqueness check cannot race. */
async function assertLinkable(tx: DbClient, employeeId: string, userId?: string) {
  await requireUsable(tx, 'employees', employeeId, 'employeeId', 'Employee');
  const holder = await tx.user.findUnique({ where: { employeeId }, select: { id: true } });
  if (holder && holder.id !== userId) {
    throw new AppError(409, 'DUPLICATE_RESOURCE', 'This employee already has a user account');
  }
}

function mapDuplicateEmail(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new AppError(409, 'DUPLICATE_RESOURCE', 'A user with this email already exists');
  }
  throw error;
}

export async function listUsers(db: Database, query: ListUsers) {
  const where: Prisma.UserWhereInput = {
    ...(query.status && { isActive: query.status === 'active' }),
    ...(query.search && {
      OR: [
        { fullName: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
      ],
    }),
  };
  const [users, totalRecords] = await db.$transaction([
    db.user.findMany({
      where,
      select: userSelect,
      orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    db.user.count({ where }),
  ]);
  return { users: users.map(toDto), totalRecords };
}

export async function getUser(db: DbClient, id: string) {
  const user = await db.user.findUnique({ where: { id }, select: userSelect });
  if (!user) throw notFound();
  return toDto(user);
}

export async function createUser(
  db: Database,
  req: Request,
  actor: UserProfile,
  input: CreateUser,
) {
  const { password, roleIds, ...fields } = input;
  const passwordHash = await hashPassword(password);
  return db
    .$transaction(async (tx) => {
      await lockAdministration(tx);
      assertHolds(
        actor,
        await permissionsOfRoles(tx, roleIds),
        'You cannot assign a role with permissions you do not hold',
      );
      if (fields.employeeId) await assertLinkable(tx, fields.employeeId);
      const { id } = await tx.user.create({
        data: {
          ...definedOnly(fields),
          fullName: fields.fullName,
          email: fields.email,
          passwordHash,
          roles: { create: roleIds.map((roleId) => ({ roleId })) },
        },
      });
      const created = await getUser(tx, id);
      await recordAudit(tx, req, {
        userId: actor.id,
        action: 'USER_CREATED',
        module: 'users',
        entityType: 'user',
        entityId: id,
        newValue: snapshot(created),
      });
      return created;
    })
    .catch(mapDuplicateEmail);
}

function snapshot(user: ReturnType<typeof toDto>) {
  return {
    fullName: user.fullName,
    email: user.email,
    isActive: user.isActive,
    roles: user.roles.map((role) => role.name),
    employee: user.employee?.employeeNumber ?? null,
  };
}

export async function updateUser(
  db: Database,
  req: Request,
  actor: UserProfile,
  id: string,
  input: UpdateUser,
) {
  const { roleIds, ...fields } = input;
  return db
    .$transaction(async (tx) => {
      await lockAdministration(tx);
      await lockUser(tx, id);
      const before = await getUser(tx, id);
      const beforeRoleIds = before.roles.map((role) => role.id);
      assertHolds(
        actor,
        await permissionsOfRoles(tx, beforeRoleIds),
        'You cannot modify a user who has permissions you do not hold',
      );
      const rolesChanged =
        roleIds !== undefined && [...roleIds].sort().join() !== [...beforeRoleIds].sort().join();

      if (id === actor.id && (rolesChanged || fields.isActive === false)) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          'You cannot change your own roles or deactivate yourself',
        );
      }

      if (rolesChanged) {
        assertHolds(
          actor,
          await permissionsOfRoles(tx, roleIds),
          'You cannot assign a role with permissions you do not hold',
        );
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: id, roleId })) });
      }
      if (fields.employeeId && fields.employeeId !== before.employee?.id) {
        await assertLinkable(tx, fields.employeeId, id);
      }
      await tx.user.update({ where: { id }, data: definedOnly(fields) });
      if (fields.isActive === false) await revokeAllSessions(tx, id);

      const activeAdmins = await tx.user.count({
        where: { isActive: true, roles: { some: { role: { name: SUPER_ADMIN } } } },
      });
      if (activeAdmins === 0) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          'At least one active Super Admin is required',
        );
      }

      const after = await getUser(tx, id);
      await recordAudit(tx, req, {
        userId: actor.id,
        action: 'USER_UPDATED',
        module: 'users',
        entityType: 'user',
        entityId: id,
        previousValue: snapshot(before),
        newValue: snapshot(after),
      });
      return after;
    })
    .catch(mapDuplicateEmail);
}

export async function listRoles(db: DbClient) {
  const roles = await db.role.findMany({
    orderBy: { name: 'asc' },
    include: { permissions: { include: { permission: true } } },
  });
  return roles.map(({ id, name, description, permissions }) => ({
    id,
    name,
    description,
    permissions: permissions.map(({ permission }) => permission.key).sort(),
  }));
}

export async function setRolePermissions(
  db: Database,
  req: Request,
  actor: UserProfile,
  roleId: string,
  keys: string[],
) {
  return db.$transaction(async (tx) => {
    await lockAdministration(tx);
    const role = (await listRoles(tx)).find((candidate) => candidate.id === roleId);
    if (!role) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Role not found');
    if (role.name === SUPER_ADMIN) {
      throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Super Admin permissions are fixed');
    }

    const added = keys.filter((key) => !role.permissions.includes(key));
    const removed = role.permissions.filter((key) => !keys.includes(key));
    assertHolds(actor, [...added, ...removed], 'You cannot change permissions you do not hold');

    const permissions = await tx.permission.findMany({ where: { key: { in: keys } } });
    await tx.rolePermission.deleteMany({ where: { roleId } });
    await tx.rolePermission.createMany({
      data: permissions.map(({ id }) => ({ roleId, permissionId: id })),
    });
    const next = [...keys].sort();
    await recordAudit(tx, req, {
      userId: actor.id,
      action: 'ROLE_PERMISSIONS_UPDATED',
      module: 'users',
      entityType: 'role',
      entityId: roleId,
      previousValue: { permissions: role.permissions },
      newValue: { permissions: next },
    });
    return { ...role, permissions: next };
  });
}
