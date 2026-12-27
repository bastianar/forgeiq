import { NavLink } from 'react-router';
import type { NavSection } from '@/components/layout/navigation';
import { cn } from '@/lib/utils';

interface SidebarNavProps {
  sections: NavSection[];
  collapsed?: boolean;
  onNavigate?: () => void;
}

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex min-h-10 items-center gap-3 rounded-md px-3 text-sm font-medium',
    isActive ? 'bg-accent text-accent-foreground' : 'text-muted hover:text-foreground',
  );

export function SidebarNav({ sections, collapsed = false, onNavigate }: SidebarNavProps) {
  return (
    <nav aria-label="Main">
      <ul className="space-y-1">
        {sections.map(({ label, icon: Icon, to, items }) => (
          <li key={label}>
            {to ? (
              <NavLink
                to={to}
                end={to === '/'}
                onClick={onNavigate}
                title={collapsed ? label : undefined}
                className={linkClass}
              >
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                <span className={collapsed ? 'sr-only' : undefined}>{label}</span>
              </NavLink>
            ) : (
              <details open>
                <summary
                  title={collapsed ? label : undefined}
                  className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-3 text-sm font-medium"
                >
                  <Icon aria-hidden="true" className="size-5 shrink-0" />
                  <span className={collapsed ? 'sr-only' : undefined}>{label}</span>
                </summary>
                <ul className={cn('space-y-1', collapsed ? 'sr-only' : 'pl-8')}>
                  {items?.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        // The overview must not stay highlighted on its sibling pages.
                        end={item.to === '/inventory'}
                        onClick={onNavigate}
                        className={linkClass}
                      >
                        {item.label}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
