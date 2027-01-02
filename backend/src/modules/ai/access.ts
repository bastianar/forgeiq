import { SUPER_ADMIN } from '../../shared/constants/permissions.js';
import type { UserProfile } from '../users/user-profile.js';
import { TOOLS, type Domain, type Tool } from './tools.js';

const domain =
  (...domains: Domain[]) =>
  (tool: Tool) =>
    domains.includes(tool.domain);
const named =
  (...names: string[]) =>
  (tool: Tool) =>
    names.includes(tool.name);

/**
 * Role tool allowlist (AI_INTEGRATION.md). Backend configuration only: the
 * role-permission API cannot widen it. Roles not listed get no tools.
 */
const ALLOWLIST: Record<string, ((tool: Tool) => boolean)[]> = {
  [SUPER_ADMIN]: [() => true],
  Executive: [() => true],
  'Production Manager': [domain('production', 'inventory', 'quality', 'maintenance', 'analytics')],
  'Warehouse Staff': [domain('inventory'), named('get_goods_receipts')],
  'Quality Control': [
    domain('production', 'quality'),
    named('get_production_report', 'get_quality_report'),
  ],
  'Maintenance Staff': [domain('maintenance')],
  'Procurement Staff': [domain('procurement')],
};

/** A tool needs `ai.chat`, a role that lists it, and every data permission it reads. */
export function toolsFor(user: Pick<UserProfile, 'roles' | 'permissions'>): Tool[] {
  if (!user.permissions.includes('ai.chat')) return [];
  const rules = user.roles.flatMap((role) =>
    Object.hasOwn(ALLOWLIST, role) ? ALLOWLIST[role]! : [],
  );
  return TOOLS.filter(
    (tool) =>
      rules.some((rule) => rule(tool)) &&
      tool.permissions.every((permission) => user.permissions.includes(permission)),
  );
}
