import type { Database } from '../../shared/db/prisma.js';
import type { PermittedActor } from '../../shared/db/workflow.js';
import { recordConsumption, recordResult } from './execution.service.js';
import { actOnOrder, createOrder, replaceAllocations } from './order.service.js';
import { createSchedule, updateSchedule } from './schedule.service.js';

const ORDERS = 200;
/** Completed orders come first, then running, planned, draft and cancelled ones. */
const COMPLETED = 100;
const RUNNING = 120;
const PLANNED = 160;
const DRAFT = 180;
/** Every completed or running order posts one output and one consumption row. */
export const PRODUCTION_LEDGER_ROWS = RUNNING * 2;

/** The running orders end on day 29, 28 December 2026, so nothing has started in the future. */
const FIRST_DAY = Date.parse('2026-11-29');

const pad = (value: number) => String(value).padStart(3, '0');

/**
 * One confirmed morning schedule and one order per row, driven through the
 * services so reservations, stock and ledger agree. Existing rows are skipped.
 */
export async function seedProduction(db: Database, planner: PermittedActor) {
  const lines = await db.productionLine.findMany({
    where: { lineCode: { startsWith: 'LINE-' } },
    orderBy: { lineCode: 'asc' },
  });
  const shift = await db.shift.findUniqueOrThrow({ where: { name: 'Morning' } });
  const output = await db.warehouse.findUniqueOrThrow({ where: { warehouseCode: 'WH-WIP' } });
  const products = await db.product.findMany({
    where: { sku: { startsWith: 'PRD-' }, isActive: true },
    orderBy: { sku: 'asc' },
    include: {
      boms: { where: { version: 1 }, include: { items: { include: { material: true } } } },
    },
  });

  for (let i = 0; i < ORDERS; i += 1) {
    const orderNumber = `MO-DEMO-${pad(i + 1)}`;
    if (await db.productionOrder.findUnique({ where: { orderNumber } })) continue;
    const line = lines[i % lines.length]!;
    const date = new Date(FIRST_DAY + Math.floor(i / lines.length) * 86_400_000);
    const iso = date.toISOString().slice(0, 10);
    const at = (time: string) => new Date(`${iso}T${time}:00+07:00`);

    const slot = { productionLineId: line.id, shiftId: shift.id, workDate: date };
    let schedule = await db.productionLineSchedule.findUnique({
      where: { productionLineId_shiftId_workDate: slot },
    });
    if (!schedule) {
      schedule = await createSchedule(db, planner, {
        ...slot,
        plannedStartAt: at('07:00'),
        plannedEndAt: at('15:00'),
      });
    }
    // Draft orders keep an unconfirmed schedule, to show the planning steps.
    if (schedule.status === 'PLANNED' && (i < PLANNED || i >= DRAFT)) {
      await updateSchedule(db, planner, schedule.id, { status: 'CONFIRMED' });
    }

    const product = products[(i * 7) % products.length]!;
    const bom = product.boms[0]!;
    const target = String(2 + (i % 4));
    const order = await createOrder(
      db,
      planner,
      {
        productId: product.id,
        bomId: bom.id,
        productionLineId: line.id,
        outputWarehouseId: output.id,
        targetQuantity: target,
        plannedStartDate: date,
        plannedEndDate: date,
        priority: (['LOW', 'MEDIUM', 'MEDIUM', 'HIGH', 'URGENT'] as const)[i % 5]!,
      },
      orderNumber,
    );
    await replaceAllocations(db, planner, order.id, [
      { productionLineScheduleId: schedule.id, plannedQuantity: target },
    ]);
    if (i >= PLANNED) {
      if (i >= DRAFT) await actOnOrder(db, planner, order.id, 'cancel');
      continue;
    }
    await actOnOrder(db, planner, order.id, 'plan');
    if (i >= RUNNING) continue;
    await actOnOrder(db, planner, order.id, 'start', at('07:05'));

    const reserved = await db.inventoryReservation.findFirstOrThrow({
      where: { productionOrderId: order.id },
      orderBy: [{ item: { material: { materialCode: 'asc' } } }, { warehouseId: 'asc' }],
      include: { item: true },
    });
    // A running order has used and made about half of what it needs.
    const share = i < COMPLETED ? 1 : 0.5;
    await recordConsumption(
      db,
      planner,
      order.id,
      {
        materialId: reserved.item.materialId!,
        warehouseId: reserved.warehouseId,
        quantity: reserved.reservedQuantity.times(share).toDecimalPlaces(4).toFixed(),
        idempotencyKey: `demo-seed:consumption:${orderNumber}`,
      },
      at('09:00'),
    );
    await recordResult(
      db,
      planner,
      order.id,
      {
        productionLineScheduleId: schedule.id,
        producedQuantity: String(i < COMPLETED ? Number(target) : Number(target) / 2),
        idempotencyKey: `demo-seed:output:${orderNumber}`,
      },
      at('14:30'),
    );
    if (i < COMPLETED) await actOnOrder(db, planner, order.id, 'complete', at('15:00'));
  }
}
