import type { Database } from '../../shared/db/prisma.js';
import type { PermittedActor } from '../../shared/db/workflow.js';
import { createAction, updateAction } from './corrective.service.js';
import { completeRework, createInspection, submitInspection } from './inspection.service.js';

/** The completed demo production orders, three inspections each. */
const BATCHES = 100;
const DEFECT_RECORDS = 100;
const ACTIONS = 20;

interface Step {
  passed: number;
  failed: number;
  rework: number;
  reinspects: boolean;
}

const step = (passed: number, failed = 0, rework = 0, reinspects = false): Step => ({
  passed,
  failed,
  rework,
  reinspects,
});

/** Order `i` made `2 + (i % 4)` units; these three inspections account for all of them. */
function stepsFor(i: number): Step[] {
  const quantity = 2 + (i % 4);
  if (quantity === 2 || i % 5 === 1) {
    const failed = i % 2;
    return [step(0, 0, 1), step(1, 0, 0, true), step(quantity - 1 - failed, failed)];
  }
  const one = (fails: boolean) => (fails ? step(0, 1) : step(1));
  return [one(i % 3 === 0), one(i % 7 === 0), step(quantity - 2)];
}

const nonConforming = (s: Step) => s.failed > 0 || s.rework > 0;

export async function seedQuality(db: Database, inspector: PermittedActor) {
  const categories = await db.defectCategory.findMany({ orderBy: { name: 'asc' } });
  const plans = Array.from({ length: BATCHES }, (_, i) => stepsFor(i));
  // One record for each inspection with a problem, a second one until there are enough.
  let seconds = DEFECT_RECORDS - plans.flat().filter(nonConforming).length;
  let found = 0;
  let actions = 0;

  for (const [i, steps] of plans.entries()) {
    const orderNumber = `MO-DEMO-${String(i + 1).padStart(3, '0')}`;
    const batch = await db.productionBatch.findFirst({
      where: { productionOrder: { orderNumber } },
      orderBy: { batchNumber: 'asc' },
    });
    if (!batch) continue;
    const nextDay = new Date(batch.productionDate.getTime() + 86_400_000);
    const at = (time: string) => new Date(`${nextDay.toISOString().slice(0, 10)}T${time}:00+07:00`);
    let reworked: string | undefined;

    for (const [n, plan] of steps.entries()) {
      const inspectionNumber = `QC-DEMO-${String(i + 1).padStart(3, '0')}-${n + 1}`;
      const defects = [];
      if (nonConforming(plan)) {
        const count = seconds > 0 ? 2 : 1;
        seconds -= count - 1;
        for (let d = 0; d < count; d += 1) {
          const category = categories[(found += 1) % categories.length]!;
          defects.push({ defectCategoryId: category.id, quantity: '1' });
        }
      }
      let inspection = await db.qualityInspection.findUnique({ where: { inspectionNumber } });
      inspection ??= await createInspection(
        db,
        inspector,
        {
          batchId: batch.id,
          ...(plan.reinspects && { reinspectionOfId: reworked! }),
          inspectedQuantity: String(plan.passed + plan.failed + plan.rework),
          passedQuantity: String(plan.passed),
          failedQuantity: String(plan.failed),
          reworkQuantity: String(plan.rework),
          inspectionDate: nextDay,
          defects,
        },
        inspectionNumber,
      );
      await submitInspection(db, inspector, inspection.id, {
        occurredAt: at(['08:00', '09:00', '10:00'][n]!),
      });
      if (plan.rework > 0) {
        reworked = inspection.id;
        await completeRework(
          db,
          inspector,
          inspection.id,
          { quantity: String(plan.rework), idempotencyKey: `demo-seed:rework:${orderNumber}` },
          at('08:30'),
        );
      }

      if (plan.failed > 0 && actions < ACTIONS) {
        actions += 1;
        const description = `Find the cause of the rejects in ${batch.batchNumber}`;
        const existing = await db.correctiveAction.findFirst({
          where: { qualityInspectionId: inspection.id },
        });
        if (existing) continue;
        const action = await createAction(db, inspector, {
          inspectionId: inspection.id,
          description,
          assignedToId: inspection.inspectorId,
          dueDate: new Date(nextDay.getTime() + 14 * 86_400_000),
        });
        const status = (['OPEN', 'IN_PROGRESS', 'COMPLETED'] as const)[actions % 3]!;
        if (status !== 'OPEN') await updateAction(db, inspector, action.id, { status });
      }
    }
  }
}
