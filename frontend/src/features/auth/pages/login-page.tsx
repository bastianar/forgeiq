import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useLocation } from 'react-router';
import { z } from 'zod';
import { FormError } from '@/components/feedback/form-message';
import { ThemeSelector } from '@/components/layout/theme-selector';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { login } from '@/features/auth/services/session';
import { useAuthStore } from '@/stores/auth-store';

const schema = z.object({
  email: z.string().trim().min(1, 'Enter your email'),
  password: z.string().min(1, 'Enter your password'),
});

/** Only paths inside this application are followed after signing in. */
function returnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/';
}

export function Component() {
  const status = useAuthStore((state) => state.status);
  const expired = useAuthStore((state) => state.sessionExpired);
  const location = useLocation();
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });

  if (status === 'authenticated') return <Navigate to={returnPath(location.state)} replace />;

  const submit = handleSubmit(async ({ email, password }) => {
    setFailure(null);
    try {
      await login(email, password);
    } catch (error) {
      setFailure(error);
    }
  });

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-4">
      <Card className="w-full max-w-sm">
        <h1 className="text-2xl font-semibold">Sign in to ForgeIQ</h1>
        <p className="mt-1 text-sm text-muted">PT Forge Automotive Manufacturing</p>
        {expired && (
          <p role="status" className="mt-4 rounded-md bg-accent p-3 text-sm text-accent-foreground">
            Your session ended. Sign in again to continue.
          </p>
        )}
        <form noValidate onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
          <Field
            label="Email"
            type="email"
            autoComplete="username"
            required
            error={errors.email?.message}
            {...register('email')}
          />
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            error={errors.password?.message}
            {...register('password')}
          />
          <FormError error={failure} />
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      </Card>
      <ThemeSelector showLabels />
    </main>
  );
}
