import type { Database } from '../../shared/db/prisma.js';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  roles: string[];
  permissions: string[];
}

const withRoles = {
  roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
} as const;

/** Returns null for unknown or deactivated users. */
export async function loadUserProfile(db: Database, userId: string): Promise<UserProfile | null> {
  const user = await db.user.findUnique({ where: { id: userId }, include: withRoles });
  if (!user?.isActive) return null;

  const permissions = user.roles.flatMap(({ role }) =>
    role.permissions.map(({ permission }) => permission.key),
  );
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    roles: user.roles.map(({ role }) => role.name).sort(),
    permissions: [...new Set(permissions)].sort(),
  };
}
