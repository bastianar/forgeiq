import type { RouteObject } from 'react-router';
import { LoadingState } from '@/components/feedback/states';
import { AppLayout } from '@/components/layout/app-layout';
import { NotFoundPage, RouteErrorPage } from '@/routes/error-pages';

export const routes: RouteObject[] = [
  {
    path: '/',
    Component: AppLayout,
    ErrorBoundary: RouteErrorPage,
    HydrateFallback: () => <LoadingState />,
    handle: { crumb: 'Home' },
    children: [
      {
        // Errors inside a page keep the surrounding layout usable.
        ErrorBoundary: RouteErrorPage,
        children: [
          {
            index: true,
            lazy: () => import('@/features/dashboard/pages/dashboard-page'),
          },
          {
            path: 'settings',
            handle: { crumb: 'Settings' },
            lazy: () => import('@/features/settings/pages/settings-page'),
          },
          { path: '*', handle: { crumb: 'Not found' }, Component: NotFoundPage },
        ],
      },
    ],
  },
];
