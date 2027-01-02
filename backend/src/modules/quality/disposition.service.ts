import { Prisma, type DefectSeverity } from '../../generated/prisma/client.js';
import type { Database } from '../../shared/db/prisma.js';
import { Decimal } from '../inventory/ledger.js';

const zero = new Decimal(0);
const total = <T>(rows: T[], value: (row: T) => Decimal) =>
  rows.reduce((sum, row) => sum.plus(value(row)), zero);

/** Where every unit of each batch currently is. The five amounts add up to the output. */
export async function listBatches(
  db: Database,
  query: { skip: number; take: number; search?: string | undefined; unresolved?: boolean },
) {
  const contains = query.search && { contains: query.search, mode: 'insensitive' as const };
  // Unresolved: some output is not yet passed or failed.
  const open = query.unresolved
    ? await db.$queryRaw<{ id: string }[]>`
        SELECT b.id FROM production_batches b
        WHERE b.quantity_produced > COALESCE((
          SELECT SUM(i.passed_quantity + i.failed_quantity) FROM quality_inspections i
          WHERE i.batch_id = b.id AND i.status <> 'PENDING'), 0)`
    : undefined;
  const where: Prisma.ProductionBatchWhereInput = {
    ...(open && { id: { in: open.map((row) => row.id) } }),
    ...(contains && {
      OR: [{ batchNumber: contains }, { product: { name: contains } }],
    }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.productionBatch.findMany({
      where,
      include: {
        product: { select: { id: true, sku: true, name: true, unit: true } },
        productionOrder: { select: { id: true, orderNumber: true } },
        inspections: { where: { status: { not: 'PENDING' } } },
      },
      orderBy: [{ productionDate: 'desc' }, { batchNumber: 'desc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.productionBatch.count({ where }),
  ]);
  const repaired = await db.inventoryTransaction.findMany({
    where: {
      referenceType: 'QC_REWORK',
      referenceId: { in: rows.flatMap((b) => b.inspections.map((i) => i.id)) },
    },
  });
  return {
    totalRecords,
    rows: rows.map(({ inspections, ...batch }) => {
      const ids = new Set(inspections.map((i) => i.id));
      const reworked = total(
        repaired.filter((row) => ids.has(row.referenceId!)),
        (row) => row.quantity,
      );
      const first = inspections.filter((i) => !i.reinspectionOfId);
      const again = inspections.filter((i) => i.reinspectionOfId);
      return {
        ...batch,
        uninspected: batch.quantityProduced.minus(total(first, (i) => i.inspectedQuantity)),
        inRework: total(inspections, (i) => i.reworkQuantity).minus(reworked),
        onHold: reworked.minus(total(again, (i) => i.inspectedQuantity)),
        passed: total(inspections, (i) => i.passedQuantity),
        quarantined: total(inspections, (i) => i.failedQuantity),
      };
    }),
  };
}

export async function listDefects(
  db: Database,
  query: {
    skip: number;
    take: number;
    defectCategoryId?: string | undefined;
    severity?: DefectSeverity | undefined;
    from?: Date | undefined;
    to?: Date | undefined;
  },
) {
  const produced = {
    ...(query.from && { gte: query.from }),
    ...(query.to && { lte: query.to }),
  };
  const where: Prisma.DefectRecordWhereInput = {
    inspection: {
      status: { not: 'PENDING' },
      // The same period as the analysis: when the batch was produced.
      ...((query.from || query.to) && { batch: { productionDate: produced } }),
    },
    ...(query.defectCategoryId && { defectCategoryId: query.defectCategoryId }),
    ...(query.severity && { category: { severity: query.severity } }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.defectRecord.findMany({
      where,
      include: {
        category: { select: { name: true, severity: true } },
        inspection: {
          select: {
            id: true,
            inspectionNumber: true,
            inspectionDate: true,
            batch: { select: { id: true, batchNumber: true, product: { select: { name: true } } } },
          },
        },
      },
      orderBy: [{ inspection: { inspectionDate: 'desc' } }, { createdAt: 'desc' }, { id: 'asc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.defectRecord.count({ where }),
  ]);
  return { rows, totalRecords };
}

/**
 * Pass and defect rates of the batches produced in a period, from the final
 * ledger dispositions, so a reinspected unit is counted once (PRD.md).
 */
export async function analyse(
  db: Database,
  period: { from?: Date; to?: Date },
  productionLineId?: string,
) {
  const line = productionLineId
    ? Prisma.sql`AND b.production_order_id IN (
        SELECT id FROM production_orders WHERE production_line_id = ${productionLineId}::uuid)`
    : Prisma.empty;
  const from = period.from
    ? Prisma.sql`AND b.production_date >= ${period.from}::date`
    : Prisma.empty;
  const to = period.to ? Prisma.sql`AND b.production_date <= ${period.to}::date` : Prisma.empty;
  const dispositions = await db.$queryRaw<{ to_status: string; quantity: Decimal }[]>`
    SELECT t.to_status::text AS to_status, SUM(t.quantity) AS quantity
    FROM inventory_transactions t
    JOIN quality_inspections i ON i.id = t.reference_id
    JOIN production_batches b ON b.id = i.batch_id
    WHERE t.reference_type = 'QC_INSPECTION' ${from} ${to} ${line}
    GROUP BY t.to_status`;
  const final = (status: string) =>
    new Decimal(dispositions.find((row) => row.to_status === status)?.quantity ?? 0);
  const passed = final('AVAILABLE');
  const failed = final('QUARANTINED');
  const decided = passed.plus(failed);
  const rate = (part: Decimal) =>
    decided.isZero() ? null : part.times(100).dividedBy(decided).toDecimalPlaces(2);

  const byCategory = await db.$queryRaw<
    { id: string; name: string; severity: DefectSeverity; quantity: Decimal }[]
  >`
    SELECT c.id, c.name, c.severity::text AS severity, SUM(d.quantity) AS quantity
    FROM defect_records d
    JOIN defect_categories c ON c.id = d.defect_category_id
    JOIN quality_inspections i ON i.id = d.quality_inspection_id AND i.status <> 'PENDING'
    JOIN production_batches b ON b.id = i.batch_id
    WHERE TRUE ${from} ${to} ${line}
    GROUP BY c.id, c.name, c.severity
    ORDER BY quantity DESC, c.name`;

  return { passed, failed, passRate: rate(passed), defectRate: rate(failed), byCategory };
}
