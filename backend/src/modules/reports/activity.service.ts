import type { Database } from '../../shared/db/prisma.js';
import type { AuditModule } from '../audit/audit.service.js';

/** Which permission lets a user see that something happened in a module. */
const DOMAINS: Partial<Record<AuditModule, string>> = {
  production: 'production.read',
  inventory: 'inventory.read',
  quality: 'quality.read',
  maintenance: 'maintenance.read',
  procurement: 'procurement.read',
  employees: 'employees.read',
};

/**
 * The latest changes in the domains the user may read. Sign-ins and user
 * administration stay in the audit log, and so do the recorded values.
 */
export function recentActivities(db: Database, permissions: readonly string[]) {
  const modules = Object.entries(DOMAINS)
    .filter(([, permission]) => permissions.includes(permission))
    .map(([module]) => module);
  return db.auditLog.findMany({
    where: { module: { in: modules } },
    select: { id: true, module: true, action: true, entityType: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: 10,
  });
}
