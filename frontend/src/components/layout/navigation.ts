import { LayoutDashboard, Settings, type LucideIcon } from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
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
 * (UI_UX_GUIDELINES.md section 4). Phase 2 filters this list by permission.
 */
export const NAVIGATION: NavSection[] = [
  { label: 'Dashboard', icon: LayoutDashboard, to: '/' },
  { label: 'Settings', icon: Settings, to: '/settings' },
];
