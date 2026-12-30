import { afterAll, describe, expect, it } from 'vitest';
import { seedDemo } from '../src/modules/master-data/demo.seed.js';
import { db, login, newApp, PASSWORD, resetDatabase } from './helpers/app.js';

afterAll(() => db.$disconnect());

const counts = async () => ({
  users: await db.user.count({ where: { employeeId: { not: null } } }),
  employees: await db.employee.count(),
  departments: await db.department.count(),
  products: await db.product.count(),
  materials: await db.material.count(),
  inventoryItems: await db.inventoryItem.count(),
  boms: await db.bomHeader.count(),
  suppliers: await db.supplier.count(),
  warehouses: await db.warehouse.count(),
  lines: await db.productionLine.count(),
  machines: await db.machine.count(),
  assignments: await db.employeeShiftAssignment.count(),
  // QC dispositions add their own ledger rows on top of the 500.
  stockEntries: await db.inventoryTransaction.count({
    where: { referenceType: { notIn: ['QC_INSPECTION', 'QC_REWORK'] } },
  }),
  inspections: await db.qualityInspection.count(),
  defects: await db.defectRecord.count(),
  correctiveActions: await db.correctiveAction.count(),
  workOrders: await db.maintenanceWorkOrder.count(),
  downtime: await db.machineDowntime.count(),
  openDowntime: await db.machineDowntime.count({ where: { endTime: null } }),
  outOfService: await db.machine.count({ where: { status: { in: ['BREAKDOWN', 'MAINTENANCE'] } } }),
  requisitions: await db.purchaseRequisition.count(),
  orders: await db.purchaseOrder.count(),
  receipts: await db.goodsReceipt.count(),
  schedules: await db.productionLineSchedule.count(),
  productionOrders: await db.productionOrder.count(),
  batches: await db.productionBatch.count(),
  consumptions: await db.materialConsumption.count(),
});

describe('demo seed', () => {
  it('creates the documented volumes, is repeatable and keeps edits', async () => {
    await resetDatabase();
    await seedDemo(db, PASSWORD);
    const first = await counts();
    expect(first).toMatchObject({
      users: 8,
      employees: 50,
      departments: 7,
      products: 30,
      materials: 50,
      inventoryItems: 80,
      boms: 30,
      suppliers: 15,
      warehouses: 3,
      lines: 4,
      machines: 20,
      stockEntries: 500,
      requisitions: 100,
      orders: 100,
      receipts: 60,
      schedules: 200,
      productionOrders: 200,
      batches: 120,
      consumptions: 120,
      inspections: 300,
      defects: 100,
      correctiveActions: 20,
      workOrders: 100,
      openDowntime: 2,
      outOfService: 2,
    });
    const byStatus = await db.productionOrder.groupBy({ by: ['status'], _count: true });
    expect(Object.fromEntries(byStatus.map((row) => [row.status, row._count]))).toEqual({
      COMPLETED: 100,
      IN_PROGRESS: 20,
      PLANNED: 40,
      DRAFT: 20,
      CANCELLED: 20,
    });
    const balances = await db.inventoryBalance.findMany();

    await db.product.update({ where: { sku: 'PRD-001' }, data: { name: 'Edited' } });
    await db.material.update({ where: { materialCode: 'RM-001' }, data: { minimumStock: 1 } });
    await db.material.create({
      data: {
        materialCode: 'RM-000',
        name: 'Added later',
        unit: 'kg',
        unitCost: 1,
        minimumStock: 0,
        inventoryItem: { create: { itemType: 'RAW_MATERIAL' } },
      },
    });
    await seedDemo(db, PASSWORD);
    await expect(counts()).resolves.toEqual({
      ...first,
      materials: first.materials + 1,
      inventoryItems: first.inventoryItems + 1,
    });
    await expect(db.inventoryBalance.findMany()).resolves.toEqual(balances);
    await expect(db.product.findUnique({ where: { sku: 'PRD-001' } })).resolves.toMatchObject({
      name: 'Edited',
    });
    await expect(login(newApp(), 'hr@forge.example')).resolves.toBeDefined();
  }, 180_000);
});
