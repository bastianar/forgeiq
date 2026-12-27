import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { THEME_PREFERENCES, useThemeStore, type ThemePreference } from '@/stores/theme-store';

const OPTIONS: Record<ThemePreference, { label: string; icon: LucideIcon }> = {
  light: { label: 'Light', icon: Sun },
  dark: { label: 'Dark', icon: Moon },
  system: { label: 'System', icon: Monitor },
};

export function ThemeSelector({ showLabels = false }: { showLabels?: boolean }) {
  const preference = useThemeStore((state) => state.preference);
  const setPreference = useThemeStore((state) => state.setPreference);

  return (
    <div
      role="group"
      aria-label="Theme"
      className="inline-flex gap-1 rounded-lg border border-border p-1"
    >
      {THEME_PREFERENCES.map((value) => {
        const { label, icon: Icon } = OPTIONS[value];
        const selected = preference === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={selected}
            title={`${label} theme`}
            onClick={() => setPreference(value)}
            className={cn(
              'inline-flex h-8 min-w-8 items-center justify-center gap-2 rounded-md px-2 text-sm',
              selected ? 'bg-accent text-accent-foreground' : 'text-muted hover:text-foreground',
            )}
          >
            <Icon aria-hidden="true" className="size-4" />
            <span className={showLabels ? undefined : 'sr-only'}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
