import { Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../shared/db/prisma.js';
import { Decimal } from '../inventory/ledger.js';
import { toDate } from '../master-data/fields.js';
import { length, subtract, union, type Interval } from './intervals.js';
import { percent, unavailable, type Kpi } from './kpi.js';
import type { Period } from './period.js';

const zero = new Decimal(0);

export interface Filters {
  period: Period;
  productionLineId?: string | undefined;
  /** Report as-of time. */
  asOf?: Date | undefined;
}

/**
 * The confirmed shifts of the period that have ended, with what was planned and
 * produced in each. Shifts still running or ahead would understate every KPI.
 */
export function loadShifts(db: Database, filters: Filters) {
  return db.productionLineSchedule.findMany({
    where: {
      status: 'CONFIRMED',
      workDate: { gte: filters.period.from, lte: filters.period.to },
      plannedEndAt: { lte: filters.asOf ?? new Date() },
      ...(filters.productionLineId && { productionLineId: filters.productionLineId }),
    },
    include: {
      productionLine: { select: { id: true, lineCode: true, name: true } },
      exclusions: true,
      allocations: {
        where: { productionOrder: { status: { in: ['PLANNED', 'IN_PROGRESS', 'COMPLETED'] } } },
      },
      results: {
        include: {
          productionOrder: {
            select: { product: { select: { id: true, idealCycleTimeSeconds: true } } },
          },
        },
      },
    },
    orderBy: [{ workDate: 'asc' }, { plannedStartAt: 'asc' }],
  });
}

export type Shifts = Awaited<ReturnType<typeof loadShifts>>;

const sum = (values: Decimal[]) => values.reduce((total, value) => total.plus(value), zero);

export function achievement(shifts: Shifts) {
  const planned = sum(shifts.flatMap((s) => s.allocations.map((a) => a.plannedQuantity)));
  const actual = sum(shifts.flatMap((s) => s.results.map((r) => r.producedQuantity)));
  return {
    planned: planned.toString(),
    actual: actual.toString(),
    achievement: planned.isZero()
      ? unavailable('Nothing was planned on the ended shifts of this period')
      : percent(actual.dividedBy(planned)),
  };
}

const range = (start: Date, end: Date): Interval => [start.getTime(), end.getTime()];

/** Final dispositions of each batch, from the ledger rather than inspection rows. */
async function dispositions(db: Database, batchIds: string[]) {
  if (batchIds.length === 0) return new Map<string, { passed: Decimal; failed: Decimal }>();
  const rows = await db.$queryRaw<{ batch_id: string; to_status: string; quantity: Decimal }[]>`
    SELECT i.batch_id, t.to_status::text AS to_status, SUM(t.quantity) AS quantity
    FROM inventory_transactions t
    JOIN quality_inspections i ON i.id = t.reference_id
    WHERE t.reference_type = 'QC_INSPECTION'
      AND i.batch_id IN (${Prisma.join(batchIds.map((id) => Prisma.sql`${id}::uuid`))})
    GROUP BY i.batch_id, t.to_status`;
  const result = new Map<string, { passed: Decimal; failed: Decimal }>();
  for (const row of rows) {
    const entry = result.get(row.batch_id) ?? { passed: zero, failed: zero };
    if (row.to_status === 'AVAILABLE') entry.passed = entry.passed.plus(row.quantity);
    if (row.to_status === 'QUARANTINED') entry.failed = entry.failed.plus(row.quantity);
    result.set(row.batch_id, entry);
  }
  return result;
}

export interface Oee {
  availability: Kpi;
  performance: Kpi;
  quality: Kpi;
  oee: Kpi;
  plannedMinutes: number;
  downtimeMinutes: number;
  operatingMinutes: number;
  output: string;
}

/** Qualifying time and ideal run time of each line, then the same over all of them. */
export async function calculateOee(db: Database, filters: Filters) {
  const asOf = filters.asOf ?? new Date();
  const shifts = await loadShifts(db, { ...filters, asOf });
  const lineIds = [...new Set(shifts.map((s) => s.productionLineId))];
  const downtime = await db.machineDowntime.findMany({
    where: {
      downtimeType: 'UNPLANNED',
      isLineStopping: true,
      machine: { productionLineId: { in: lineIds } },
    },
    include: { machine: { select: { productionLineId: true } } },
  });
  const batches = await db.productionBatch.findMany({
    where: { id: { in: shifts.flatMap((s) => s.results.map((r) => r.batchId)) } },
    select: { id: true, quantityProduced: true },
  });
  const decided = await dispositions(
    db,
    batches.map((b) => b.id),
  );

  function measure(selected: Shifts): Oee {
    let planned = 0;
    let stopped = 0;
    for (const lineId of new Set(selected.map((s) => s.productionLineId))) {
      const own = selected.filter((s) => s.productionLineId === lineId);
      // Union over the line first, so overlapping shifts and machines count once.
      const windows = union(
        own.flatMap((s) =>
          subtract(
            [range(s.plannedStartAt, s.plannedEndAt)],
            s.exclusions.map((x) => range(x.startAt, x.endAt)),
          ),
        ),
      );
      const stops = downtime
        .filter((d) => d.machine.productionLineId === lineId)
        .map((d) => range(d.startTime, d.endTime ?? asOf));
      planned += length(windows);
      stopped += length(windows) - length(subtract(windows, stops));
    }
    const operating = planned - stopped;

    const results = selected.flatMap((s) => s.results);
    const output = sum(results.map((r) => r.producedQuantity));
    let idealSeconds = zero;
    let missingCycle = false;
    for (const result of results) {
      const cycle = result.productionOrder.product.idealCycleTimeSeconds;
      if (cycle) idealSeconds = idealSeconds.plus(cycle.times(result.producedQuantity));
      else missingCycle = true;
    }

    const availability =
      planned === 0
        ? unavailable('No confirmed shift has ended in this period')
        : percent(new Decimal(operating).dividedBy(planned));
    const performance =
      operating === 0
        ? unavailable('There is no operating time')
        : missingCycle
          ? unavailable('A produced item has no ideal cycle time')
          : percent(idealSeconds.times(1000).dividedBy(operating));

    const ids = new Set(results.map((r) => r.batchId));
    let passed = zero;
    let failed = zero;
    let pending = false;
    for (const batch of batches.filter((b) => ids.has(b.id))) {
      const final = decided.get(batch.id) ?? { passed: zero, failed: zero };
      passed = passed.plus(final.passed);
      failed = failed.plus(final.failed);
      if (final.passed.plus(final.failed).lessThan(batch.quantityProduced)) pending = true;
    }
    const judged = passed.plus(failed);
    const quality = judged.isZero()
      ? unavailable(
          output.isZero() ? 'Nothing was produced' : 'No output has a final QC disposition yet',
        )
      : percent(
          passed.dividedBy(judged),
          pending ? 'Some output still awaits a final QC disposition' : undefined,
        );

    let oee: Kpi;
    if (availability.value === null || performance.value === null || quality.value === null) {
      oee = unavailable(
        availability.reason ?? performance.reason ?? quality.reason ?? 'Data is missing',
      );
    } else {
      // From the unrounded parts.
      const ratio = new Decimal(operating)
        .dividedBy(planned)
        .times(idealSeconds.times(1000).dividedBy(operating))
        .times(passed.dividedBy(judged));
      oee = percent(ratio, quality.status === 'PROVISIONAL' ? quality.reason : undefined);
    }

    return {
      availability,
      performance,
      quality,
      oee,
      plannedMinutes: Math.round(planned / 60_000),
      downtimeMinutes: Math.round(stopped / 60_000),
      operatingMinutes: Math.round(operating / 60_000),
      output: output.toString(),
    };
  }

  const lines = lineIds
    .map((lineId) => {
      const own = shifts.filter((s) => s.productionLineId === lineId);
      return { line: own[0]!.productionLine, ...measure(own) };
    })
    .sort((a, b) => a.line.lineCode.localeCompare(b.line.lineCode));
  return { total: measure(shifts), lines };
}

/** Planned against produced, per work date. */
export function trend(shifts: Shifts) {
  const days = [...new Set(shifts.map((s) => toDate(s.workDate)))];
  return days.map((date) => {
    const { planned, actual } = achievement(shifts.filter((s) => toDate(s.workDate) === date));
    return { date, planned, actual };
  });
}
