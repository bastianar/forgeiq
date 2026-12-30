import { z } from 'zod';
import {
  activeFilter,
  code,
  date,
  decimal,
  id,
  optionalEmail,
  optionalText,
  text,
  time,
  toDate,
  toTime,
} from './fields.js';
import { invalid, requireUsable } from './references.js';
import type { Input, Resource, Row } from './resource.js';

const isActive = z.boolean().optional();
const activeFilters = { isActive: activeFilter };
const byActive = (query: Input) =>
  query.isActive === undefined ? {} : { isActive: query.isActive };

/** Strict create schema plus its all-optional update counterpart. */
function schemas<S extends z.ZodRawShape>(create: S, update: z.ZodRawShape = create) {
  return {
    createSchema: z.strictObject(create),
    updateSchema: z.strictObject(update).partial(),
  };
}

/** Today in the plant's time zone (Asia/Jakarta, UTC+7, no daylight saving). */
const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

const department: Resource = {
  path: '/departments',
  model: 'department',
  table: 'departments',
  label: 'Department',
  module: 'employees',
  permissions: { read: 'employees.read', create: 'employees.manage', update: 'employees.manage' },
  ...schemas({ name: text(120), description: optionalText(500), isActive }),
  searchFields: ['name', 'description'],
  sortFields: ['name', 'createdAt'],
  filters: activeFilters,
  where: byActive,
  uniqueName: 'name',
  duplicateMessage: 'A department with this name already exists',
};

const employeeShape = {
  employeeNumber: code,
  fullName: text(120),
  email: optionalEmail,
  phone: optionalText(40),
  departmentId: id,
  position: text(120),
  employmentStatus: z.enum(['ACTIVE', 'INACTIVE', 'ON_LEAVE', 'RESIGNED']).optional(),
  hireDate: date,
};

const employee: Resource = {
  path: '/employees',
  model: 'employee',
  table: 'employees',
  label: 'Employee',
  module: 'employees',
  permissions: { read: 'employees.read', create: 'employees.manage', update: 'employees.manage' },
  ...schemas(employeeShape),
  searchFields: ['employeeNumber', 'fullName', 'email', 'position'],
  sortFields: ['fullName', 'employeeNumber', 'hireDate', 'createdAt'],
  filters: {
    departmentId: id.optional(),
    employmentStatus: employeeShape.employmentStatus,
  },
  where: ({ departmentId, employmentStatus }) => ({
    deletedAt: null,
    ...(departmentId ? { departmentId } : {}),
    ...(employmentStatus ? { employmentStatus } : {}),
  }),
  include: { department: { select: { id: true, name: true } } },
  toDto: (row: Row) => ({
    ...row,
    deletedAt: undefined,
    hireDate: toDate(row.hireDate as Date),
  }),
  duplicateMessage: 'An employee with this employee number already exists',
  check: async (tx, input, existing) => {
    const next = input.departmentId as string | undefined;
    if (next && next !== existing?.departmentId) {
      await requireUsable(tx, 'departments', next, 'departmentId', 'Department');
    }
  },
};

const shiftShape = {
  name: text(120),
  startTime: time,
  endTime: time,
  description: optionalText(500),
  isActive,
};

const shift: Resource = {
  path: '/shifts',
  model: 'shift',
  table: 'shifts',
  label: 'Shift',
  module: 'employees',
  permissions: { read: 'employees.read', create: 'employees.manage', update: 'employees.manage' },
  ...schemas(shiftShape),
  searchFields: ['name'],
  sortFields: ['startTime', 'name'],
  filters: activeFilters,
  where: byActive,
  toDto: (row) => ({
    ...row,
    startTime: toTime(row.startTime as Date),
    endTime: toTime(row.endTime as Date),
  }),
  uniqueName: 'name',
  duplicateMessage: 'A shift with this name already exists',
  // An end before the start means the shift crosses midnight; equal times have no duration.
  check: (_tx, input, existing) => {
    const start = (input.startTime ?? existing?.startTime) as Date;
    const end = (input.endTime ?? existing?.endTime) as Date;
    if (start.getTime() === end.getTime()) {
      return Promise.reject(invalid('endTime', 'End time must differ from start time'));
    }
    return Promise.resolve();
  },
};

const productShape = {
  sku: code,
  name: text(160),
  description: optionalText(1000),
  category: text(80),
  unit: text(20),
  standardCost: decimal(16, 2),
  idealCycleTimeSeconds: decimal(9, 3, { positive: true }).nullable().optional(),
  isActive,
};

const product: Resource = {
  path: '/inventory/products',
  model: 'product',
  table: 'products',
  label: 'Product',
  module: 'inventory',
  permissions: {
    read: 'inventory.read',
    create: 'production.manage_master',
    update: 'production.manage_master',
  },
  ...schemas(productShape),
  searchFields: ['sku', 'name', 'category'],
  sortFields: ['name', 'sku', 'category', 'createdAt'],
  filters: activeFilters,
  where: byActive,
  duplicateMessage: 'A product with this SKU already exists',
  createData: (input) => ({ ...input, inventoryItem: { create: { itemType: 'PRODUCT' } } }),
};

const materialShape = {
  materialCode: code,
  name: text(160),
  description: optionalText(1000),
  unit: text(20),
  unitCost: decimal(16, 2),
  minimumStock: decimal(14, 4),
  isActive,
};
const itemType = z.enum(['RAW_MATERIAL', 'COMPONENT']);

const material: Resource = {
  path: '/inventory/materials',
  model: 'material',
  table: 'materials',
  label: 'Material',
  module: 'inventory',
  permissions: {
    read: 'inventory.read',
    create: 'inventory.manage_master',
    update: 'inventory.manage_master',
  },
  // The item type is fixed at creation because stock is classified by it.
  ...schemas({ ...materialShape, itemType }, materialShape),
  searchFields: ['materialCode', 'name'],
  sortFields: ['name', 'materialCode', 'createdAt'],
  filters: { ...activeFilters, itemType: itemType.optional() },
  where: (query) => ({
    ...byActive(query),
    ...(query.itemType ? { inventoryItem: { itemType: query.itemType } } : {}),
  }),
  include: { inventoryItem: { select: { itemType: true } } },
  toDto: ({ inventoryItem, ...row }) => ({
    ...row,
    itemType: (inventoryItem as { itemType: string }).itemType,
  }),
  duplicateMessage: 'A material with this material code already exists',
  createData: ({ itemType: type, ...input }) => ({
    ...input,
    inventoryItem: { create: { itemType: type } },
  }),
};

const warehouse: Resource = {
  path: '/inventory/warehouses',
  model: 'warehouse',
  table: 'warehouses',
  label: 'Warehouse',
  module: 'inventory',
  permissions: {
    read: 'inventory.read',
    create: 'inventory.manage_master',
    update: 'inventory.manage_master',
  },
  ...schemas({ warehouseCode: code, name: text(160), location: text(200), isActive }),
  searchFields: ['warehouseCode', 'name', 'location'],
  sortFields: ['name', 'warehouseCode', 'createdAt'],
  filters: activeFilters,
  where: byActive,
  duplicateMessage: 'A warehouse with this warehouse code already exists',
};

const productionLine: Resource = {
  path: '/production/lines',
  model: 'productionLine',
  table: 'production_lines',
  label: 'Production line',
  module: 'production',
  permissions: {
    read: 'production.read',
    create: 'production.manage_master',
    update: 'production.manage_master',
  },
  ...schemas({
    lineCode: code,
    name: text(160),
    description: optionalText(1000),
    capacityPerShift: decimal(14, 4, { positive: true }),
    isActive,
  }),
  searchFields: ['lineCode', 'name'],
  sortFields: ['lineCode', 'name', 'createdAt'],
  filters: activeFilters,
  where: byActive,
  duplicateMessage: 'A production line with this line code already exists',
};

const machineShape = {
  machineCode: code,
  name: text(160),
  productionLineId: id,
  manufacturer: optionalText(160),
  installationDate: date.nullable().optional(),
  isActive,
};

const machine: Resource = {
  path: '/maintenance/machines',
  model: 'machine',
  table: 'machines',
  label: 'Machine',
  module: 'maintenance',
  permissions: {
    read: 'maintenance.read',
    create: 'maintenance.manage',
    update: 'maintenance.manage',
  },
  // Later status changes come from downtime, work orders and readiness checks.
  ...schemas({ ...machineShape, status: z.enum(['OPERATIONAL', 'IDLE']).optional() }, machineShape),
  searchFields: ['machineCode', 'name', 'manufacturer'],
  sortFields: ['machineCode', 'name', 'createdAt'],
  filters: {
    ...activeFilters,
    productionLineId: id.optional(),
    status: z.enum(['OPERATIONAL', 'IDLE', 'MAINTENANCE', 'BREAKDOWN']).optional(),
  },
  where: (query) => ({
    ...byActive(query),
    ...(query.productionLineId ? { productionLineId: query.productionLineId } : {}),
    ...(query.status ? { status: query.status } : {}),
  }),
  include: { productionLine: { select: { id: true, lineCode: true, name: true } } },
  toDto: (row) => ({
    ...row,
    installationDate: row.installationDate ? toDate(row.installationDate as Date) : null,
  }),
  duplicateMessage: 'A machine with this machine code already exists',
  check: async (tx, input, existing) => {
    const installed = input.installationDate as Date | null | undefined;
    if (installed && toDate(installed) > today()) {
      throw invalid('installationDate', 'Installation date cannot be in the future');
    }
    const next = input.productionLineId as string | undefined;
    if (next && next !== existing?.productionLineId) {
      await requireUsable(tx, 'production_lines', next, 'productionLineId', 'Production line');
    }
    if (!existing) return;
    const machineId = existing.id as string;
    // Downtime counts against the line the machine stood on, so history pins it there.
    if (next && next !== existing.productionLineId) {
      if (await tx.machineDowntime.findFirst({ where: { machineId } })) {
        throw invalid('productionLineId', 'A machine with downtime history cannot change line');
      }
    }
    if (input.isActive === false) {
      if (await tx.machineDowntime.findFirst({ where: { machineId, endTime: null } })) {
        throw invalid('isActive', 'Verify the machine ready before deactivating it');
      }
    }
  },
};

const severity = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

const defectCategory: Resource = {
  path: '/quality/defect-categories',
  model: 'defectCategory',
  table: 'defect_categories',
  label: 'Defect category',
  module: 'quality',
  permissions: { read: 'quality.read', create: 'quality.manage', update: 'quality.manage' },
  ...schemas({ name: text(120), description: optionalText(500), severity, isActive }),
  searchFields: ['name', 'description'],
  sortFields: ['name', 'severity'],
  filters: { ...activeFilters, severity: severity.optional() },
  where: (query) => ({
    ...byActive(query),
    ...(query.severity ? { severity: query.severity } : {}),
  }),
  uniqueName: 'name',
  duplicateMessage: 'A defect category with this name already exists',
};

const supplier: Resource = {
  path: '/procurement/suppliers',
  model: 'supplier',
  table: 'suppliers',
  label: 'Supplier',
  module: 'procurement',
  permissions: {
    read: 'procurement.read',
    create: 'procurement.create',
    update: 'procurement.update',
  },
  ...schemas({
    supplierCode: code,
    name: text(160),
    contactPerson: optionalText(120),
    email: optionalEmail,
    phone: optionalText(40),
    address: optionalText(500),
    isActive,
  }),
  searchFields: ['supplierCode', 'name', 'contactPerson', 'email'],
  sortFields: ['name', 'supplierCode', 'createdAt'],
  filters: activeFilters,
  where: byActive,
  duplicateMessage: 'A supplier with this supplier code already exists',
};

export const RESOURCES: Resource[] = [
  department,
  employee,
  shift,
  product,
  material,
  warehouse,
  productionLine,
  machine,
  defectCategory,
  supplier,
];
