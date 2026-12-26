import { DEFAULT_ROLES, PERMISSIONS, SUPER_ADMIN } from '../../shared/constants/permissions.js';
import type { Database } from '../../shared/db/prisma.js';
import { hashPassword } from '../../shared/utils/password.js';

/**
 * Repeatable and non-destructive: existing roles keep the permissions an
 * administrator gave them (Super Admin is always topped up), and an existing
 * account is never modified.
 */
export async function seedIdentity(db: Database, admin?: { email: string; password: string }) {
  await db.permission.createMany({
    data: PERMISSIONS.map((key) => ({ key, description: key })),
    skipDuplicates: true,
  });
  const permissions = await db.permission.findMany();
  const idByKey = new Map(permissions.map((permission) => [permission.key, permission.id]));

  for (const { name, description, permissions: keys } of DEFAULT_ROLES) {
    const existing = await db.role.findUnique({ where: { name } });
    if (existing && name !== SUPER_ADMIN) continue;
    const role = existing ?? (await db.role.create({ data: { name, description } }));
    await db.rolePermission.createMany({
      data: keys.map((key) => ({ roleId: role.id, permissionId: idByKey.get(key)! })),
      skipDuplicates: true,
    });
  }

  if (!admin || (await db.user.findUnique({ where: { email: admin.email } }))) return;
  const role = await db.role.findUniqueOrThrow({ where: { name: SUPER_ADMIN } });
  await db.user.create({
    data: {
      fullName: 'System Administrator',
      email: admin.email,
      passwordHash: await hashPassword(admin.password),
      roles: { create: { roleId: role.id } },
    },
  });
}
