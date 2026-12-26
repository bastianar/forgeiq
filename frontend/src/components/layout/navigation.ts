import { LayoutDashboard, Settings, ShieldCheck, type LucideIcon } from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
  /** Hidden without this permission; the API enforces it independently. */
  permission?: string;
}

export interface NavSection {
  label: string;
  icon: LucideIcon;
  /** A section is either a single link (`to`) or a group of links (`items`). */
  to?: string;
  items?: NavItem[];
}

/**
 * Only pages that exist are listed; later phases add their module groups here
 * (UI_UX_GUIDELINES.md section 4).
 */
export const NAVIGATION: NavSection[] = [
  { label: 'Dashboard', icon: LayoutDashboard, to: '/' },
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
    if (!section.items) return [section];
    const items = section.items.filter(
      (item) => !item.permission || permissions.includes(item.permission),
    );
    return items.length > 0 ? [{ ...section, items }] : [];
  });
}
