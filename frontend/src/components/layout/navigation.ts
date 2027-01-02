import {
  Bot,
  ChartColumn,
  Boxes,
  Factory,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  ShoppingCart,
  SquareCheckBig,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
  /** Hidden without this permission; the API enforces it independently. */
  /** With several keys, holding any one of them is enough. */
  permission?: string | string[];
}

export interface NavSection {
  label: string;
  icon: LucideIcon;
  /** A section is either a single link (`to`) or a group of links (`items`). */
  to?: string;
  permission?: string;
  items?: NavItem[];
}

/**
 * Only pages that exist are listed; later phases add their module groups here
 * (UI_UX_GUIDELINES.md section 4).
 */
export const NAVIGATION: NavSection[] = [
  { label: 'Dashboard', icon: LayoutDashboard, to: '/' },
  { label: 'AI Assistant', icon: Bot, to: '/assistant', permission: 'ai.chat' },
  {
    label: 'Reports and analytics',
    icon: ChartColumn,
    items: [
      { label: 'OEE', to: '/analytics/oee', permission: 'analytics.read' },
      { label: 'Reports', to: '/reports', permission: 'reports.read' },
    ],
  },
  {
    label: 'Production',
    icon: Factory,
    items: [
      { label: 'Production orders', to: '/production/orders', permission: 'production.read' },
      { label: 'Line schedules', to: '/production/schedules', permission: 'production.read' },
      { label: 'Production lines', to: '/production/lines', permission: 'production.read' },
      { label: 'Bills of materials', to: '/production/boms', permission: 'production.read' },
    ],
  },
  {
    label: 'Inventory',
    icon: Boxes,
    items: [
      { label: 'Overview', to: '/inventory', permission: 'inventory.read' },
      { label: 'Balances', to: '/inventory/balances', permission: 'inventory.read' },
      { label: 'Transactions', to: '/inventory/transactions', permission: 'inventory.read' },
      { label: 'Reservations', to: '/inventory/reservations', permission: 'inventory.read' },
      { label: 'Stock operations', to: '/inventory/operations', permission: 'inventory.read' },
      { label: 'Products', to: '/inventory/products', permission: 'inventory.read' },
      { label: 'Materials', to: '/inventory/materials', permission: 'inventory.read' },
      { label: 'Warehouses', to: '/inventory/warehouses', permission: 'inventory.read' },
    ],
  },
  {
    label: 'Quality',
    icon: SquareCheckBig,
    items: [
      { label: 'Batches', to: '/quality/batches', permission: 'quality.read' },
      { label: 'Inspections', to: '/quality/inspections', permission: 'quality.read' },
      { label: 'Defect analysis', to: '/quality/analysis', permission: 'quality.read' },
      { label: 'Corrective actions', to: '/quality/actions', permission: 'quality.read' },
      { label: 'Defect categories', to: '/quality/defect-categories', permission: 'quality.read' },
    ],
  },
  {
    label: 'Maintenance',
    icon: Wrench,
    items: [
      { label: 'Machine status', to: '/maintenance/status', permission: 'maintenance.read' },
      { label: 'Work orders', to: '/maintenance/work-orders', permission: 'maintenance.read' },
      { label: 'Downtime', to: '/maintenance/downtime', permission: 'maintenance.read' },
      { label: 'Machines', to: '/maintenance/machines', permission: 'maintenance.read' },
    ],
  },
  {
    label: 'Procurement',
    icon: ShoppingCart,
    items: [
      {
        label: 'Requisitions',
        to: '/procurement/requisitions',
        permission: ['procurement.read', 'procurement.request'],
      },
      { label: 'Purchase orders', to: '/procurement/orders', permission: 'procurement.read' },
      { label: 'Goods receipts', to: '/procurement/receipts', permission: 'procurement.read' },
      { label: 'Suppliers', to: '/procurement/suppliers', permission: 'procurement.read' },
    ],
  },
  {
    label: 'Workforce',
    icon: Users,
    items: [
      { label: 'Employees', to: '/employees', permission: 'employees.read' },
      { label: 'Departments', to: '/departments', permission: 'employees.read' },
      { label: 'Shifts', to: '/shifts', permission: 'employees.read' },
      { label: 'Shift assignments', to: '/shift-assignments', permission: 'employees.read' },
    ],
  },
  {
    label: 'Administration',
    icon: ShieldCheck,
    items: [
      { label: 'Users', to: '/users', permission: 'users.manage' },
      { label: 'Roles', to: '/roles', permission: 'users.manage' },
      { label: 'Audit log', to: '/audit-logs', permission: 'audit.read' },
    ],
  },
  { label: 'Settings', icon: Settings, to: '/settings' },
];

export function visibleNavigation(permissions: string[]): NavSection[] {
  return NAVIGATION.flatMap((section) => {
    if (!section.items) {
      return !section.permission || permissions.includes(section.permission) ? [section] : [];
    }
    const items = section.items.filter(
      (item) =>
        !item.permission || [item.permission].flat().some((key) => permissions.includes(key)),
    );
    return items.length > 0 ? [{ ...section, items }] : [];
  });
}
