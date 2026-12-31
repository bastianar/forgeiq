import type { Database } from '../../shared/db/prisma.js';
import { moveStock } from '../inventory/stock.service.js';
import { PRODUCTION_LEDGER_ROWS, seedProduction } from '../production/production.seed.js';
import { actOnOrder, createOrder } from '../procurement/order.service.js';
import { confirmReceipt, createReceipt } from '../procurement/receipt.service.js';
import { actOnRequisition, createRequisition } from '../procurement/requisition.service.js';
import { seedMaintenance } from '../maintenance/maintenance.seed.js';
import { seedQuality } from '../quality/quality.seed.js';
import { loadUserProfile } from '../users/user-profile.js';
import { hashPassword } from '../../shared/utils/password.js';
import { seedIdentity } from '../users/identity.seed.js';

/*
 * Synthetic data for the fictional PT Forge Automotive Manufacturing
 * (DATABASE_SCHEMA.md section 15). Values are derived from the row number, so
 * every run produces the same records. Existing records are never modified.
 * Transactional data is added by the phases that implement it.
 */

const range = (count: number) => Array.from({ length: count }, (_, index) => index);
const pad = (value: number, width = 3) => String(value).padStart(width, '0');
const pick = <T>(list: readonly T[], index: number): T => list[index % list.length]!;
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const clock = (value: string) => new Date(`1970-01-01T${value}:00.000Z`);

const DEPARTMENTS = [
  'Production',
  'Quality Control',
  'Maintenance',
  'Warehouse',
  'Procurement',
  'Human Resources',
  'Management',
] as const;

const FIRST = ['Budi', 'Sari', 'Agus', 'Dewi', 'Rizky', 'Putri', 'Andi', 'Wulan', 'Hendra', 'Maya'];
const LAST = ['Santoso', 'Wijaya', 'Pratama', 'Lestari', 'Hidayat'];

/** One demo account per default role, each linked to an employee of a matching department. */
export const DEMO_USERS = [
  { role: 'Super Admin', email: 'superadmin@forge.example', department: 'Management' },
  { role: 'Production Manager', email: 'production@forge.example', department: 'Production' },
  { role: 'Warehouse Staff', email: 'warehouse@forge.example', department: 'Warehouse' },
  { role: 'Quality Control', email: 'quality@forge.example', department: 'Quality Control' },
  { role: 'Maintenance Staff', email: 'maintenance@forge.example', department: 'Maintenance' },
  { role: 'Procurement Staff', email: 'procurement@forge.example', department: 'Procurement' },
  { role: 'HR Staff', email: 'hr@forge.example', department: 'Human Resources' },
  { role: 'Executive', email: 'executive@forge.example', department: 'Management' },
] as const;

const PART_FAMILIES = [
  { category: 'Braking', name: 'Brake pad set' },
  { category: 'Braking', name: 'Brake disc' },
  { category: 'Suspension', name: 'Shock absorber' },
  { category: 'Suspension', name: 'Control arm' },
  { category: 'Engine', name: 'Engine mounting' },
  { category: 'Engine', name: 'Oil filter' },
  { category: 'Body', name: 'Door hinge' },
  { category: 'Body', name: 'Bumper bracket' },
  { category: 'Exhaust', name: 'Exhaust flange' },
  { category: 'Transmission', name: 'Clutch plate' },
] as const;

const RAW_MATERIALS = [
  { name: 'Cold rolled steel sheet', unit: 'kg', cost: 14500 },
  { name: 'Aluminium ingot', unit: 'kg', cost: 38000 },
  { name: 'Natural rubber compound', unit: 'kg', cost: 27000 },
  { name: 'Friction material', unit: 'kg', cost: 52000 },
  { name: 'Powder coating', unit: 'kg', cost: 61000 },
] as const;

const COMPONENTS = [
  { name: 'Hex bolt M8', unit: 'pcs', cost: 900 },
  { name: 'Rubber bushing', unit: 'pcs', cost: 6500 },
  { name: 'Coil spring', unit: 'pcs', cost: 42000 },
  { name: 'Ball bearing', unit: 'pcs', cost: 31000 },
  { name: 'Filter paper', unit: 'pcs', cost: 4200 },
] as const;

const SHIFTS = [
  { name: 'Morning', startTime: '07:00', endTime: '15:00' },
  { name: 'Afternoon', startTime: '15:00', endTime: '23:00' },
  { name: 'Night', startTime: '23:00', endTime: '07:00' },
] as const;

const DEFECTS = [
  { name: 'Surface scratch', severity: 'LOW' },
  { name: 'Paint blemish', severity: 'LOW' },
  { name: 'Dimensional deviation', severity: 'MEDIUM' },
  { name: 'Burr', severity: 'MEDIUM' },
  { name: 'Weld porosity', severity: 'HIGH' },
  { name: 'Material crack', severity: 'CRITICAL' },
] as const;

const DEMO_ORDERS = 100;
/** The 50 seeded materials: raw materials first, then components. */
const materialCode = (i: number) => `${i < 25 ? 'RM' : 'CP'}-${pad(i + 1)}`;

/**
 * 100 requisitions and orders in every stage, driven through the services so
 * that order totals, receipts and stock agree. Existing numbers are skipped.
 */
async function seedProcurement(db: Database) {
  const actor = async (role: (typeof DEMO_USERS)[number]['role']) => {
    const email = DEMO_USERS.find((user) => user.role === role)!.email;
    const user = (await db.user.findUniqueOrThrow({ where: { email } })).id;
    return { userId: user, permissions: (await loadUserProfile(db, user))!.permissions };
  };
  const requester = await actor('Production Manager');
  const buyer = await actor('Procurement Staff');
  const approver = await actor('Super Admin');
  const receiver = await actor('Warehouse Staff');
  const materials = await db.material.findMany({
    where: { materialCode: { in: range(50).map(materialCode) } },
    orderBy: { materialCode: 'asc' },
  });
  const suppliers = await db.supplier.findMany({
    where: { supplierCode: { startsWith: 'SUP-' } },
    orderBy: { supplierCode: 'asc' },
  });
  const warehouse = await db.warehouse.findUniqueOrThrow({ where: { warehouseCode: 'WH-RM' } });

  for (const i of range(DEMO_ORDERS)) {
    const requisitionNumber = `PR-DEMO-${pad(i + 1)}`;
    if (await db.purchaseRequisition.findUnique({ where: { requisitionNumber } })) continue;
    const lines = range(1 + (i % 2)).map((n) => {
      const material = pick(materials, i * 3 + n * 7);
      return { material, quantity: String(20 + ((i + n) % 5) * 10) };
    });
    const requisition = await createRequisition(
      db,
      requester,
      {
        items: lines.map((line) => ({
          materialId: line.material.id,
          requestedQuantity: line.quantity,
        })),
      },
      requisitionNumber,
    );
    await actOnRequisition(db, requester, requisition.id, 'submit');
    await actOnRequisition(db, approver, requisition.id, 'approve');

    const orderDate = new Date(day('2026-09-01').getTime() + i * 86_400_000);
    const order = await createOrder(
      db,
      buyer,
      {
        requisitionId: requisition.id,
        supplierId: pick(suppliers, i).id,
        orderDate,
        expectedDeliveryDate: new Date(orderDate.getTime() + 7 * 86_400_000),
        items: lines.map((line) => ({
          materialId: line.material.id,
          orderedQuantity: line.quantity,
          unitPrice: line.material.unitCost.toString(),
        })),
      },
      `PO-DEMO-${pad(i + 1)}`,
    );

    // 0 draft, 1 pending, 2 approved, 3 sent, 4 partly received, 5 closed short, else complete.
    const stage = i % 10;
    if (stage === 0) continue;
    await actOnOrder(db, buyer, order.id, 'submit');
    if (stage === 1) continue;
    await actOnOrder(db, approver, order.id, 'approve');
    if (stage === 2) continue;
    await actOnOrder(db, buyer, order.id, 'send');
    if (stage === 3) continue;

    const partial = stage === 4 || stage === 5;
    const receipt = await createReceipt(
      db,
      receiver,
      {
        purchaseOrderId: order.id,
        warehouseId: warehouse.id,
        items: order.items.map((item, n) => {
          const received = Number(item.orderedQuantity) / (partial ? 2 : 1);
          const rejected = n === 0 && stage === 6 ? 2 : 0;
          return {
            purchaseOrderItemId: item.id,
            receivedQuantity: String(received),
            acceptedQuantity: String(received - rejected),
            rejectedQuantity: String(rejected),
          };
        }),
      },
      `GR-DEMO-${pad(i + 1)}`,
    );
    await confirmReceipt(db, receiver, receipt.id, new Date(orderDate.getTime() + 6 * 86_400_000));
    if (stage === 5) {
      await actOnOrder(db, approver, order.id, 'close-short', 'Supplier cannot deliver the rest');
    }
  }
}

/**
 * 500 ledger rows posted through the stock service, so balances reconcile.
 * Every entry has a fixed idempotency key: running the seed again moves nothing.
 */
async function seedStock(db: Database) {
  // Goods receipts have posted part of the 500 rows; production posts its share after this.
  const LEDGER_ROWS =
    500 -
    PRODUCTION_LEDGER_ROWS -
    (await db.inventoryTransaction.count({
      where: { transactionType: 'GOODS_RECEIPT' },
    }));
  const actor = {
    userId: (await db.user.findUniqueOrThrow({ where: { email: DEMO_USERS[0].email } })).id,
  };
  const warehouses = await db.warehouse.findMany();
  const warehouse = (code: string) => warehouses.find((w) => w.warehouseCode === code)!.id;
  // Only the seeded codes, in seed order, so later additions change nothing here.
  const found = await db.inventoryItem.findMany({ include: { material: true, product: true } });
  const byCode = new Map(
    found.map((item) => [item.material?.materialCode ?? item.product!.sku, item]),
  );
  const items = [
    ...range(50).map((i) => ({
      code: materialCode(i),
      minimum: 100 + (i % 8) * 50,
      home: 'WH-RM',
    })),
    ...range(30).map((i) => ({ code: `PRD-${pad(i + 1)}`, minimum: 100, home: 'WH-FG' })),
  ].flatMap((entry) => {
    const item = byCode.get(entry.code);
    return item ? [{ ...entry, id: item.id, isMaterial: Boolean(item.material) }] : [];
  });
  const home = (i: number) => warehouse(items[i]!.home);

  let rows = 0;
  const post = async (operation: Parameters<typeof moveStock>[2]) => {
    // Three hours apart from 1 September 2026, plant time.
    const occurredAt = new Date(Date.parse('2026-09-01T08:00:00+07:00') + rows * 3 * 3_600_000);
    // An entry that exists is left alone, whatever has been edited since.
    const done = await db.inventoryTransaction.findUnique({
      where: { idempotencyKey: operation.idempotencyKey },
    });
    if (done) {
      rows += done.transferGroupId ? 2 : 1;
      return;
    }
    const { transactions } = await moveStock(db, actor, { ...operation, occurredAt });
    rows += transactions.length;
  };

  for (const [i, item] of items.entries()) {
    await post({
      kind: 'stock-in',
      itemId: item.id,
      warehouseId: home(i),
      // Every tenth material starts below its minimum, to show the low-stock view.
      quantity: String(item.isMaterial && i % 10 === 0 ? item.minimum - 40 : item.minimum + 120),
      idempotencyKey: `demo-seed:opening:${item.code}`,
      notes: 'Opening stock',
    });
  }

  for (let step = 0; rows < LEDGER_ROWS; step += 1) {
    const i = (step * 7) % items.length;
    const common = {
      itemId: items[i]!.id,
      quantity: String(1 + (step % 4)),
      idempotencyKey: `demo-seed:movement:${step}`,
    };
    const kind = step % 6;
    if (kind === 1) {
      await post({ kind: 'stock-in', warehouseId: home(i), ...common });
    } else if (kind === 3 && rows <= LEDGER_ROWS - 2) {
      await post({
        kind: 'transfer',
        fromWarehouseId: home(i),
        toWarehouseId: warehouse('WH-WIP'),
        status: 'AVAILABLE',
        ...common,
      });
    } else if (kind === 4 && step % 4 === 0) {
      await post({
        kind: 'reclassification',
        warehouseId: home(i),
        fromStatus: 'AVAILABLE',
        toStatus: 'QUARANTINED',
        notes: 'Damaged packaging',
        ...common,
      });
    } else if (kind === 5) {
      await post({
        kind: 'adjustment',
        warehouseId: home(i),
        direction: step % 2 ? 'IN' : 'OUT',
        status: 'AVAILABLE',
        notes: 'Cycle count correction',
        ...common,
      });
    } else {
      await post({ kind: 'stock-out', warehouseId: home(i), ...common });
    }
  }
}

export async function seedDemo(db: Database, password: string) {
  await seedIdentity(db);

  await db.department.createMany({
    data: DEPARTMENTS.map((name) => ({ name })),
    skipDuplicates: true,
  });
  const departments = await db.department.findMany();
  const departmentId = (name: string) => departments.find((d) => d.name === name)!.id;

  // The first employees belong to the demo accounts; the rest are spread out.
  await db.employee.createMany({
    data: range(50).map((i) => ({
      employeeNumber: `EMP-${pad(i + 1)}`,
      fullName: `${pick(FIRST, i)} ${pick(LAST, Math.floor(i / FIRST.length) + i)}`,
      departmentId: departmentId(DEMO_USERS[i]?.department ?? pick(DEPARTMENTS.slice(0, 4), i)),
      position: DEMO_USERS[i]?.role ?? (i % 7 === 0 ? 'Supervisor' : 'Operator'),
      hireDate: day(`20${18 + (i % 7)}-${pad((i % 12) + 1, 2)}-${pad((i % 27) + 1, 2)}`),
    })),
    skipDuplicates: true,
  });
  const employees = await db.employee.findMany({ orderBy: { employeeNumber: 'asc' } });

  const passwordHash = await hashPassword(password);
  for (const [index, account] of DEMO_USERS.entries()) {
    if (await db.user.findUnique({ where: { email: account.email } })) continue;
    const employee = employees.find((e) => e.employeeNumber === `EMP-${pad(index + 1)}`);
    const linked = employee && (await db.user.findUnique({ where: { employeeId: employee.id } }));
    const role = await db.role.findUniqueOrThrow({ where: { name: account.role } });
    await db.user.create({
      data: {
        fullName: employee?.fullName ?? account.role,
        email: account.email,
        passwordHash,
        employeeId: employee && !linked ? employee.id : null,
        roles: { create: { roleId: role.id } },
      },
    });
  }

  await db.shift.createMany({
    data: SHIFTS.map(({ name, startTime, endTime }) => ({
      name,
      startTime: clock(startTime),
      endTime: clock(endTime),
    })),
    skipDuplicates: true,
  });
  const shifts = await db.shift.findMany({ where: { name: { in: SHIFTS.map((s) => s.name) } } });

  // Two working weeks of rosters for the production floor.
  const workDays = range(14)
    .map((offset) => new Date(day('2026-12-21').getTime() + offset * 86_400_000))
    .filter((date) => date.getUTCDay() % 6 !== 0);
  await db.employeeShiftAssignment.createMany({
    data: employees.slice(8).flatMap((employee, i) =>
      workDays.map((workDate) => ({
        employeeId: employee.id,
        shiftId: pick(shifts, i).id,
        workDate,
      })),
    ),
    skipDuplicates: true,
  });

  for (const i of range(30)) {
    const family = pick(PART_FAMILIES, i);
    const sku = `PRD-${pad(i + 1)}`;
    await db.product.upsert({
      where: { sku },
      update: {},
      create: {
        sku,
        name: `${family.name} type ${'ABC'[Math.floor(i / PART_FAMILIES.length)]}`,
        category: family.category,
        // Demo orders run a few lots a shift, each taking over an hour.
        unit: 'lot',
        standardCost: 85_000 + i * 7_500,
        idealCycleTimeSeconds: 4500 + (i % 10) * 120,
        inventoryItem: { create: { itemType: 'PRODUCT' } },
      },
    });
  }

  for (const i of range(50)) {
    // The first half are raw materials, the second half components.
    const isRaw = i < 25;
    const base = pick<{ name: string; unit: string; cost: number }>(
      isRaw ? RAW_MATERIALS : COMPONENTS,
      i,
    );
    const materialCode = `${isRaw ? 'RM' : 'CP'}-${pad(i + 1)}`;
    await db.material.upsert({
      where: { materialCode },
      update: {},
      create: {
        materialCode,
        name: `${base.name} grade ${Math.floor((i % 25) / 5) + 1}`,
        unit: base.unit,
        unitCost: base.cost + (i % 5) * 250,
        minimumStock: 100 + (i % 8) * 50,
        inventoryItem: { create: { itemType: isRaw ? 'RAW_MATERIAL' : 'COMPONENT' } },
      },
    });
  }

  const products = await db.product.findMany({ orderBy: { sku: 'asc' } });
  const materials = await db.material.findMany({ orderBy: { materialCode: 'asc' } });
  const raw = materials.filter((m) => m.materialCode.startsWith('RM-'));
  const components = materials.filter((m) => m.materialCode.startsWith('CP-'));
  for (const [i, product] of products.filter((p) => p.sku.startsWith('PRD-')).entries()) {
    if (await db.bomHeader.findFirst({ where: { productId: product.id } })) continue;
    await db.bomHeader.create({
      data: {
        productId: product.id,
        version: 1,
        items: {
          create: [
            { materialId: pick(raw, i).id, quantityRequired: 1 + (i % 4) * 0.25 },
            { materialId: pick(components, i).id, quantityRequired: 2 + (i % 3) },
            { materialId: pick(components, i + 1).id, quantityRequired: 4, wastePercentage: 2 },
          ],
        },
      },
    });
  }

  await db.warehouse.createMany({
    data: [
      { warehouseCode: 'WH-RM', name: 'Raw material warehouse', location: 'Karawang plant A' },
      { warehouseCode: 'WH-WIP', name: 'Work-in-progress store', location: 'Karawang plant A' },
      { warehouseCode: 'WH-FG', name: 'Finished goods warehouse', location: 'Karawang plant B' },
    ],
    skipDuplicates: true,
  });

  await db.productionLine.createMany({
    data: ['Stamping', 'Machining', 'Assembly', 'Painting'].map((name, i) => ({
      lineCode: `LINE-${i + 1}`,
      name: `${name} line`,
      capacityPerShift: 400 + i * 100,
    })),
    skipDuplicates: true,
  });
  const lines = await db.productionLine.findMany({
    where: { lineCode: { startsWith: 'LINE-' } },
    orderBy: { lineCode: 'asc' },
  });
  const MACHINES = ['Hydraulic press', 'CNC lathe', 'Welding robot', 'Paint booth', 'Conveyor'];
  await db.machine.createMany({
    data: range(20).map((i) => ({
      machineCode: `MCH-${pad(i + 1)}`,
      name: `${pick(MACHINES, i)} ${Math.floor(i / MACHINES.length) + 1}`,
      productionLineId: pick(lines, i).id,
      manufacturer: pick(['Nusantara Machinery', 'Forge Tooling', 'Sakura Industrial'], i),
      installationDate: day(`20${19 + (i % 6)}-${pad((i % 12) + 1, 2)}-15`),
    })),
    skipDuplicates: true,
  });

  await db.defectCategory.createMany({ data: [...DEFECTS], skipDuplicates: true });

  await db.supplier.createMany({
    data: range(15).map((i) => ({
      supplierCode: `SUP-${pad(i + 1)}`,
      name: `PT Contoh Pemasok ${pad(i + 1, 2)}`,
      contactPerson: `${pick(FIRST, i + 3)} ${pick(LAST, i)}`,
      email: `sales${i + 1}@supplier.example`,
      phone: `+62 21 555 ${pad(1000 + i, 4)}`,
      address: 'Kawasan Industri, Jawa Barat',
    })),
    skipDuplicates: true,
  });

  await seedProcurement(db);
  await seedStock(db);

  const email = DEMO_USERS.find((user) => user.role === 'Production Manager')!.email;
  const planner = (await db.user.findUniqueOrThrow({ where: { email } })).id;
  await seedProduction(db, {
    userId: planner,
    permissions: (await loadUserProfile(db, planner))!.permissions,
  });

  const inspector = DEMO_USERS.find((user) => user.role === 'Quality Control')!.email;
  const inspectorId = (await db.user.findUniqueOrThrow({ where: { email: inspector } })).id;
  await seedQuality(db, {
    userId: inspectorId,
    permissions: (await loadUserProfile(db, inspectorId))!.permissions,
  });

  const technician = DEMO_USERS.find((user) => user.role === 'Maintenance Staff')!.email;
  await seedMaintenance(db, (await db.user.findUniqueOrThrow({ where: { email: technician } })).id);
}
