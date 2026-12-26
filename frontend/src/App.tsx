import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { RouterProvider, type createBrowserRouter } from 'react-router';
import { ThemeSync } from '@/components/layout/theme-sync';
import { createQueryClient } from '@/lib/query-client';
import { useAuthStore } from '@/stores/auth-store';

export function App({ router }: { router: ReturnType<typeof createBrowserRouter> }) {
  const [queryClient] = useState(createQueryClient);

  // Data cached for one account must never be shown to another.
  useEffect(
    () =>
      useAuthStore.subscribe((state, previous) => {
        if (previous.user && state.user?.id !== previous.user.id) queryClient.clear();
      }),
    [queryClient],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeSync />
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
