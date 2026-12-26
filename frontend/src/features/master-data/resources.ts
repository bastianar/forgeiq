import { LOOKUPS, type Lookup, type MasterRecord, type Option } from './services/api';

export interface FieldConfig {
  name: string;
  label: string;
  type?: 'text' | 'textarea' | 'email' | 'date' | 'time' | 'decimal' | 'select' | 'lookup';
  required?: boolean;
  maxLength?: number;
  hint?: string;
  options?: Option[];
  /** Narrower choices while the record is being created. */
  createOptions?: Option[];
  lookup?: Lookup;
  /** The record's present choice, used when the lookup no longer offers it. */
  current?: (record: MasterRecord) => Option | undefined;
  /** Sent only when creating; shown read-only afterwards. */
  createOnly?: boolean;
  defaultValue?: string;
}

export interface FilterConfig {
  name: string;
  label: string;
  options?: Option[];
  lookup?: Lookup;
}

export interface ResourceConfig {
  /** Both the API path and the page address. */
  path: string;
  title: string;
  singular: string;
  description: string;
  read: string;
  create: string;
  update: string;
  searchHint: string;
  columns: { header: string; value: (record: MasterRecord) => string; link?: true }[];
  filters: FilterConfig[];
  fields: FieldConfig[];
  /** Records that are deactivated with a button instead of being deleted. */
  deactivatable?: boolean;
}

const options = (...values: string[]): Option[] =>
  values.map((value) => ({
    value,
    label: value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' '),
  }));

const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '—';

const column = (header: string, name: string, link?: true) => ({
  header,
  value: (record: MasterRecord) => text(record[name]),
  ...(link && { link }),
});

const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR' });
const moneyColumn = (header: string, name: string) => ({
  header,
  value: (record: MasterRecord) => money.format(Number(record[name])),
});

const statusColumn = {
  header: 'Status',
  value: (record: MasterRecord) => (record.isActive ? 'Active' : 'Inactive'),
};
const statusFilter: FilterConfig = {
  name: 'isActive',
  label: 'Status',
  options: [
    { value: 'true', label: 'Active' },
    { value: 'false', label: 'Inactive' },
  ],
};

const name = (maxLength: number): FieldConfig => ({
  name: 'name',
  label: 'Name',
  required: true,
  maxLength,
});
const description = (maxLength: number): FieldConfig => ({
  name: 'description',
  label: 'Description',
  type: 'textarea',
  maxLength,
});
const codeField = (field: string, label: string): FieldConfig => ({
  name: field,
  label,
  required: true,
  maxLength: 40,
  hint: 'Saved in capital letters.',
});

const nested = (record: MasterRecord, key: string) =>
  record[key] as { id: string; name: string } | undefined;

const EMPLOYMENT = options('ACTIVE', 'INACTIVE', 'ON_LEAVE', 'RESIGNED');
const ITEM_TYPES = options('RAW_MATERIAL', 'COMPONENT');
const SEVERITIES = options('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
const MACHINE_STATUSES = options('OPERATIONAL', 'IDLE', 'MAINTENANCE', 'BREAKDOWN');

const employeeDomain = {
  read: 'employees.read',
  create: 'employees.manage',
  update: 'employees.manage',
};

export const RESOURCES = {
  employees: {
    path: '/employees',
    title: 'Employees',
    singular: 'employee',
    description: 'People, their department and employment status.',
    ...employeeDomain,
    searchHint: 'Number, name, email or position',
    columns: [
      column('Number', 'employeeNumber', true),
      column('Name', 'fullName'),
      { header: 'Department', value: (r) => text(nested(r, 'department')?.name) },
      column('Position', 'position'),
      { header: 'Status', value: (r) => text(r.employmentStatus).replaceAll('_', ' ') },
    ],
    filters: [
      { name: 'departmentId', label: 'Department', lookup: LOOKUPS.departments },
      { name: 'employmentStatus', label: 'Employment status', options: EMPLOYMENT },
    ],
    fields: [
      codeField('employeeNumber', 'Employee number'),
      { name: 'fullName', label: 'Full name', required: true, maxLength: 120 },
      {
        name: 'departmentId',
        label: 'Department',
        type: 'lookup',
        required: true,
        lookup: LOOKUPS.departments,
        current: (r) => {
          const department = nested(r, 'department');
          return department && { value: department.id, label: department.name };
        },
      },
      { name: 'position', label: 'Position', required: true, maxLength: 120 },
      {
        name: 'employmentStatus',
        label: 'Employment status',
        type: 'select',
        required: true,
        options: EMPLOYMENT,
        defaultValue: 'ACTIVE',
      },
      { name: 'hireDate', label: 'Hire date', type: 'date', required: true },
      { name: 'email', label: 'Email', type: 'email', maxLength: 254 },
      { name: 'phone', label: 'Phone', maxLength: 40 },
    ],
  },
  departments: {
    path: '/departments',
    title: 'Departments',
    singular: 'department',
    description: 'Organisational units employees belong to.',
    ...employeeDomain,
    searchHint: 'Name or description',
    columns: [column('Name', 'name', true), column('Description', 'description'), statusColumn],
    filters: [statusFilter],
    fields: [name(120), description(500)],
    deactivatable: true,
  },
  shifts: {
    path: '/shifts',
    title: 'Shifts',
    singular: 'shift',
    description: 'Working hours in plant time (Asia/Jakarta).',
    ...employeeDomain,
    searchHint: 'Name',
    columns: [
      column('Name', 'name', true),
      column('Starts', 'startTime'),
      column('Ends', 'endTime'),
      statusColumn,
    ],
    filters: [statusFilter],
    fields: [
      name(120),
      { name: 'startTime', label: 'Start time', type: 'time', required: true },
      {
        name: 'endTime',
        label: 'End time',
        type: 'time',
        required: true,
        hint: 'An earlier time than the start means the shift ends the next day.',
      },
      description(500),
    ],
    deactivatable: true,
  },
  products: {
    path: '/inventory/products',
    title: 'Products',
    singular: 'product',
    description: 'Finished goods the plant produces.',
    read: 'inventory.read',
    create: 'production.manage_master',
    update: 'production.manage_master',
    searchHint: 'SKU, name or category',
    columns: [
      column('SKU', 'sku', true),
      column('Name', 'name'),
      column('Category', 'category'),
      moneyColumn('Standard cost', 'standardCost'),
      statusColumn,
    ],
    filters: [statusFilter],
    fields: [
      codeField('sku', 'SKU'),
      name(160),
      { name: 'category', label: 'Category', required: true, maxLength: 80 },
      { name: 'unit', label: 'Unit', required: true, maxLength: 20, hint: 'For example pcs.' },
      { name: 'standardCost', label: 'Standard cost (IDR)', type: 'decimal', required: true },
      { name: 'idealCycleTimeSeconds', label: 'Ideal cycle time (seconds)', type: 'decimal' },
      description(1000),
    ],
    deactivatable: true,
  },
  materials: {
    path: '/inventory/materials',
    title: 'Materials',
    singular: 'material',
    description: 'Raw materials and components used in production.',
    read: 'inventory.read',
    create: 'inventory.manage_master',
    update: 'inventory.manage_master',
    searchHint: 'Code or name',
    columns: [
      column('Code', 'materialCode', true),
      column('Name', 'name'),
      { header: 'Type', value: (r) => text(r.itemType).replaceAll('_', ' ') },
      column('Unit', 'unit'),
      moneyColumn('Unit cost', 'unitCost'),
      column('Minimum stock', 'minimumStock'),
      statusColumn,
    ],
    filters: [{ name: 'itemType', label: 'Type', options: ITEM_TYPES }, statusFilter],
    fields: [
      codeField('materialCode', 'Material code'),
      name(160),
      {
        name: 'itemType',
        label: 'Type',
        type: 'select',
        required: true,
        options: ITEM_TYPES,
        createOnly: true,
        defaultValue: 'RAW_MATERIAL',
      },
      { name: 'unit', label: 'Unit', required: true, maxLength: 20, hint: 'For example kg.' },
      { name: 'unitCost', label: 'Unit cost (IDR)', type: 'decimal', required: true },
      { name: 'minimumStock', label: 'Minimum stock', type: 'decimal', required: true },
      description(1000),
    ],
    deactivatable: true,
  },
  warehouses: {
    path: '/inventory/warehouses',
    title: 'Warehouses',
    singular: 'warehouse',
    description: 'Places where stock is kept.',
    read: 'inventory.read',
    create: 'inventory.manage_master',
    update: 'inventory.manage_master',
    searchHint: 'Code, name or location',
    columns: [
      column('Code', 'warehouseCode', true),
      column('Name', 'name'),
      column('Location', 'location'),
      statusColumn,
    ],
    filters: [statusFilter],
    fields: [
      codeField('warehouseCode', 'Warehouse code'),
      name(160),
      { name: 'location', label: 'Location', required: true, maxLength: 200 },
    ],
    deactivatable: true,
  },
  lines: {
    path: '/production/lines',
    title: 'Production lines',
    singular: 'production line',
    description: 'Lines and the quantity each can produce in one shift.',
    read: 'production.read',
    create: 'production.manage_master',
    update: 'production.manage_master',
    searchHint: 'Code or name',
    columns: [
      column('Code', 'lineCode', true),
      column('Name', 'name'),
      column('Capacity per shift', 'capacityPerShift'),
      statusColumn,
    ],
    filters: [statusFilter],
    fields: [
      codeField('lineCode', 'Line code'),
      name(160),
      { name: 'capacityPerShift', label: 'Capacity per shift', type: 'decimal', required: true },
      description(1000),
    ],
    deactivatable: true,
  },
  machines: {
    path: '/maintenance/machines',
    title: 'Machines',
    singular: 'machine',
    description: 'Equipment installed on the production lines.',
    read: 'maintenance.read',
    create: 'maintenance.manage',
    update: 'maintenance.manage',
    searchHint: 'Code, name or manufacturer',
    columns: [
      column('Code', 'machineCode', true),
      column('Name', 'name'),
      { header: 'Line', value: (r) => text(nested(r, 'productionLine')?.name) },
      column('Machine status', 'status'),
      statusColumn,
    ],
    filters: [{ name: 'status', label: 'Machine status', options: MACHINE_STATUSES }, statusFilter],
    fields: [
      codeField('machineCode', 'Machine code'),
      name(160),
      {
        name: 'productionLineId',
        label: 'Production line',
        type: 'lookup',
        required: true,
        lookup: LOOKUPS.lines,
        current: (r) => {
          const line = nested(r, 'productionLine');
          return line && { value: line.id, label: line.name };
        },
      },
      {
        name: 'status',
        label: 'Machine status',
        type: 'select',
        required: true,
        // Also offered after creation to show the current value.
        options: MACHINE_STATUSES,
        createOptions: options('OPERATIONAL', 'IDLE'),
        createOnly: true,
        defaultValue: 'OPERATIONAL',
        hint: 'After creation the status follows downtime and work orders.',
      },
      { name: 'manufacturer', label: 'Manufacturer', maxLength: 160 },
      { name: 'installationDate', label: 'Installation date', type: 'date' },
    ],
    deactivatable: true,
  },
  defectCategories: {
    path: '/quality/defect-categories',
    title: 'Defect categories',
    singular: 'defect category',
    description: 'How inspection defects are classified.',
    read: 'quality.read',
    create: 'quality.manage',
    update: 'quality.manage',
    searchHint: 'Name or description',
    columns: [column('Name', 'name', true), column('Severity', 'severity'), statusColumn],
    filters: [{ name: 'severity', label: 'Severity', options: SEVERITIES }, statusFilter],
    fields: [
      name(120),
      {
        name: 'severity',
        label: 'Severity',
        type: 'select',
        required: true,
        options: SEVERITIES,
        defaultValue: 'LOW',
      },
      description(500),
    ],
    deactivatable: true,
  },
  suppliers: {
    path: '/procurement/suppliers',
    title: 'Suppliers',
    singular: 'supplier',
    description: 'Vendors materials are bought from.',
    read: 'procurement.read',
    create: 'procurement.create',
    update: 'procurement.update',
    searchHint: 'Code, name, contact or email',
    columns: [
      column('Code', 'supplierCode', true),
      column('Name', 'name'),
      column('Contact', 'contactPerson'),
      column('Email', 'email'),
      statusColumn,
    ],
    filters: [statusFilter],
    fields: [
      codeField('supplierCode', 'Supplier code'),
      name(160),
      { name: 'contactPerson', label: 'Contact person', maxLength: 120 },
      { name: 'email', label: 'Email', type: 'email', maxLength: 254 },
      { name: 'phone', label: 'Phone', maxLength: 40 },
      { name: 'address', label: 'Address', type: 'textarea', maxLength: 500 },
    ],
    deactivatable: true,
  },
} satisfies Record<string, ResourceConfig>;

/** BOMs share the list page; their form has line items and is written separately. */
export const BOMS: ResourceConfig = {
  path: '/production/boms',
  title: 'Bills of materials',
  singular: 'BOM',
  description: 'Materials needed per product, kept as numbered versions.',
  read: 'production.read',
  create: 'production.manage_master',
  update: 'production.manage_master',
  searchHint: 'Product SKU or name',
  columns: [
    {
      header: 'Product',
      value: (r) => {
        const product = r.product as { sku: string; name: string };
        return `${product.sku} · ${product.name}`;
      },
      link: true,
    },
    column('Version', 'version'),
    column('Materials', 'itemCount'),
    statusColumn,
  ],
  filters: [statusFilter],
  fields: [],
};
