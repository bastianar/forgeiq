import { ShieldAlert } from 'lucide-react';
import { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { ErrorState, LoadingState } from '@/components/feedback/states';
import { Card } from '@/components/ui/card';
import { restoreSession } from '@/features/auth/services/session';
import { useAuthStore, useCurrentUser } from '@/stores/auth-store';

/** Usability only: the API enforces authentication and permissions itself. */
export function RequireAuth() {
  const status = useAuthStore((state) => state.status);
  const signedOut = useAuthStore((state) => state.signedOut);
  const location = useLocation();

  useEffect(() => {
    if (status === 'unknown') void restoreSession();
  }, [status]);

  if (status === 'unknown') {
    return (
      <div className="p-8">
        <LoadingState label="Restoring your session" />
      </div>
    );
  }
  if (status === 'unavailable') {
    return (
      <div className="p-8">
        <ErrorState
          description="The server could not be reached."
          onRetry={() => useAuthStore.setState({ status: 'unknown' })}
        />
      </div>
    );
  }
  if (status === 'anonymous') {
    const state = signedOut ? null : { from: location.pathname + location.search };
    return <Navigate to="/login" replace state={state} />;
  }
  return <Outlet />;
}

/** With several keys, holding any one of them is enough. */
export function RequirePermission({ permission }: { permission: string | string[] }) {
  const held = useCurrentUser()?.permissions ?? [];
  if ([permission].flat().some((key) => held.includes(key))) return <Outlet />;
  return (
    <Card role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
      <ShieldAlert aria-hidden="true" className="size-8 text-danger" />
      <h1 className="text-lg font-semibold">Access denied</h1>
      <p className="max-w-md text-sm text-muted">
        Your role does not include access to this page. Ask an administrator if you need it.
      </p>
    </Card>
  );
}
