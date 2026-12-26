import { create } from 'zustand';

export interface CurrentUser {
  id: string;
  fullName: string;
  email: string;
  roles: string[];
  permissions: string[];
}

interface AuthState {
  status: 'unknown' | 'authenticated' | 'anonymous' | 'unavailable';
  user: CurrentUser | null;
  /** Held in memory only; never written to browser storage. */
  accessToken: string | null;
  sessionExpired: boolean;
  /** True after a deliberate sign out, so the next user does not inherit the page. */
  signedOut: boolean;
  signIn: (user: CurrentUser, accessToken: string) => void;
  signOut: (reason?: 'expired' | 'logout') => void;
}

export const initialAuthState = {
  status: 'unknown',
  user: null,
  accessToken: null,
  sessionExpired: false,
  signedOut: false,
} as const;

export const useAuthStore = create<AuthState>((set) => ({
  ...initialAuthState,
  signIn: (user, accessToken) =>
    set({
      status: 'authenticated',
      user,
      accessToken,
      sessionExpired: false,
      signedOut: false,
    }),
  signOut: (reason) =>
    set({
      ...initialAuthState,
      status: 'anonymous',
      sessionExpired: reason === 'expired',
      signedOut: reason === 'logout',
    }),
}));

export const useCurrentUser = () => useAuthStore((state) => state.user);

export function useCan(permission: string): boolean {
  return useAuthStore((state) => state.user?.permissions.includes(permission) ?? false);
}
