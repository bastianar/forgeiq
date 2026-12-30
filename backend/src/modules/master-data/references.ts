import { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';

export const invalid = (field: string, message: string) =>
  new AppError(422, 'VALIDATION_ERROR', message, [{ field: `body.${field}`, message }]);

/** Condition under which a record may be picked by another record. */
const USABLE = {
  departments: Prisma.sql`is_active`,
  employees: Prisma.sql`employment_status = 'ACTIVE' AND deleted_at IS NULL`,
  shifts: Prisma.sql`is_active`,
  products: Prisma.sql`is_active`,
  materials: Prisma.sql`is_active`,
  production_lines: Prisma.sql`is_active`,
  warehouses: Prisma.sql`is_active`,
  bom_headers: Prisma.sql`is_active`,
  defect_categories: Prisma.sql`is_active`,
  machines: Prisma.sql`is_active`,
};

/**
 * Rejects a reference to a missing or inactive record. `FOR SHARE` keeps the
 * record from being deactivated until the transaction that points at it commits.
 */
export async function requireUsable(
  tx: DbClient,
  table: keyof typeof USABLE,
  id: string,
  field: string,
  label: string,
): Promise<void> {
  const rows = await tx.$queryRaw<{ usable: boolean }[]>(
    Prisma.sql`SELECT (${USABLE[table]}) AS usable FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${id}::uuid FOR SHARE`,
  );
  if (!rows[0]) throw invalid(field, `${label} does not exist`);
  if (!rows[0].usable) throw invalid(field, `${label} is inactive`);
}

/** Serialises writers of one record so checks and audit snapshots stay accurate. */
export async function lockRow(tx: DbClient, table: string, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${id}::uuid FOR UPDATE`;
}

export function mapUniqueViolation(message: string) {
  return (error: unknown): never => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError(409, 'DUPLICATE_RESOURCE', message);
    }
    throw error;
  };
}
