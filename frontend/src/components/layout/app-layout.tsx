import { Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Outlet, useNavigation } from 'react-router';
import { Breadcrumbs } from '@/components/layout/breadcrumbs';
import { NAVIGATION } from '@/components/layout/navigation';
import { SidebarNav } from '@/components/layout/sidebar-nav';
import { ThemeSelector } from '@/components/layout/theme-selector';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function Brand({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <p className="px-3 text-lg font-bold tracking-tight">
      <span aria-hidden={collapsed}>{collapsed ? 'FQ' : 'ForgeIQ'}</span>
    </p>
  );
}

export function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const loading = useNavigation().state === 'loading';
  const closeDrawer = () => drawer.current?.close();

  return (
    <div className="flex min-h-screen">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:m-2 focus:rounded-md focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>

      <aside
        className={cn(
          'sticky top-0 hidden h-screen shrink-0 flex-col gap-6 overflow-y-auto border-r border-border bg-surface p-3 lg:flex',
          collapsed ? 'w-20' : 'w-64',
        )}
      >
        <div className="pt-2">
          <Brand collapsed={collapsed} />
        </div>
        <SidebarNav sections={NAVIGATION} collapsed={collapsed} />
        <Button
          variant="ghost"
          size="icon"
          className="mt-auto"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => setCollapsed((value) => !value)}
        >
          {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
        </Button>
      </aside>

      {/* Native modal dialog: traps focus and closes on Escape. */}
      <dialog
        ref={drawer}
        aria-label="Navigation menu"
        className="m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r border-border bg-surface p-3 text-foreground"
      >
        <div className="mb-6 flex items-center justify-between">
          <Brand />
          <Button variant="ghost" size="icon" aria-label="Close menu" onClick={closeDrawer}>
            <X aria-hidden="true" />
          </Button>
        </div>
        <SidebarNav sections={NAVIGATION} onNavigate={closeDrawer} />
      </dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-2 lg:px-8">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label="Open menu"
            onClick={() => drawer.current?.showModal()}
          >
            <Menu aria-hidden="true" />
          </Button>
          <Breadcrumbs />
          <div className="ml-auto">
            <ThemeSelector />
          </div>
        </header>
        <main id="content" tabIndex={-1} aria-busy={loading} className="flex-1 p-4 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
