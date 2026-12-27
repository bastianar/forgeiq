import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { resetSessionCache } from '@/features/auth/services/session';
import { http } from '@/services/api-client';
import { initialAuthState, useAuthStore } from '@/stores/auth-store';

const defaultAdapter = http.defaults.adapter;

/** Controls the fake OS colour scheme used by tests. */
export const colorScheme = {
  dark: false,
  listeners: new Set<() => void>(),
  set(dark: boolean) {
    this.dark = dark;
    this.listeners.forEach((listener) => listener());
  },
};

beforeEach(() => {
  window.matchMedia = () =>
    ({
      get matches() {
        return colorScheme.dark;
      },
      addEventListener: (_type: string, listener: () => void) =>
        colorScheme.listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        colorScheme.listeners.delete(listener),
    }) as unknown as MediaQueryList;

  // jsdom does not implement modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

afterEach(() => {
  cleanup();
  colorScheme.dark = false;
  colorScheme.listeners.clear();
  window.localStorage.clear();
  document.documentElement.classList.remove('dark');
  http.defaults.adapter = defaultAdapter;
  resetSessionCache();
  useAuthStore.setState(initialAuthState);
});
