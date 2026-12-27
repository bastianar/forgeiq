import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { routes } from '@/routes/routes';
import { useThemeStore } from '@/stores/theme-store';
import { fakeApi } from '@/test-api';
import { colorScheme } from '@/test-setup';

function renderAt(path: string) {
  return render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

const isDark = () => document.documentElement.classList.contains('dark');

beforeEach(() => {
  fakeApi();
  useThemeStore.setState({ preference: 'system' });
});

describe('navigation', () => {
  it('moves between pages and updates the breadcrumb', async () => {
    renderAt('/');
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' });

    const [sidebar] = screen.getAllByRole('navigation', { name: 'Main' });
    fireEvent.click(within(sidebar!).getByRole('link', { name: 'Settings' }));

    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(breadcrumb).getByText('Settings').getAttribute('aria-current')).toBe('page');
  });

  it('shows a not-found page inside the layout', async () => {
    renderAt('/missing');

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Open menu' })).toBeDefined();
  });

  it('opens the mobile menu and closes it after navigating', async () => {
    renderAt('/');
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
    const drawer = document.querySelector('dialog')!;

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(drawer.open).toBe(true);

    fireEvent.click(within(drawer).getByRole('link', { name: 'Settings', hidden: true }));
    expect(drawer.open).toBe(false);
  });
});

describe('theme', () => {
  const choose = (name: string) =>
    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${name}$`) })[0]!);

  it('follows the operating system in system mode', async () => {
    renderAt('/');
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
    expect(isDark()).toBe(false);

    act(() => colorScheme.set(true));
    expect(isDark()).toBe(true);
  });

  it('keeps an explicit choice and persists it', async () => {
    renderAt('/');
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' });

    choose('Dark');
    expect(isDark()).toBe(true);
    expect(window.localStorage.getItem('forgeiq.theme')).toBe('dark');

    choose('Light');
    act(() => colorScheme.set(true));
    expect(isDark()).toBe(false);
  });
});
