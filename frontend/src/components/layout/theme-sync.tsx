import { useEffect } from 'react';
import { useThemeStore } from '@/stores/theme-store';

/** Applies the selected theme to <html> and follows the OS in system mode. */
export function ThemeSync() {
  const preference = useThemeStore((state) => state.preference);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = preference === 'dark' || (preference === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [preference]);

  return null;
}
