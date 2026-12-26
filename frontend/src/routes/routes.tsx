import type { RouteObject } from 'react-router';
import { LoadingState } from '@/components/feedback/states';
import { AppLayout } from '@/components/layout/app-layout';
import { RequireAuth, RequirePermission } from '@/features/auth/components/guards';
import { NotFoundPage, RouteErrorPage } from '@/routes/error-pages';

const guarded = (permission: string, children: RouteObject[]): RouteObject => ({
  element: <RequirePermission permission={permission} />,
  children,
});

export const routes: RouteObject[] = [
  {
    path: '/login',
    ErrorBoundary: RouteErrorPage,
    HydrateFallback: () => <LoadingState />,
    lazy: () => import('@/features/auth/pages/login-page'),
  },
  {
    Component: RequireAuth,
    ErrorBoundary: RouteErrorPage,
    HydrateFallback: () => <LoadingState />,
    children: [
      {
        path: '/',
        Component: AppLayout,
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
              guarded('users.manage', [
                {
                  path: 'users',
                  handle: { crumb: 'Users' },
                  children: [
                    { index: true, lazy: () => import('@/features/users/pages/users-page') },
                    {
                      path: 'new',
                      handle: { crumb: 'New user' },
                      lazy: () => import('@/features/users/pages/user-form-page'),
                    },
                    {
                      path: ':id',
                      handle: { crumb: 'Edit user' },
                      lazy: () => import('@/features/users/pages/user-form-page'),
                    },
                  ],
                },
                {
                  path: 'roles',
                  handle: { crumb: 'Roles' },
                  lazy: () => import('@/features/users/pages/roles-page'),
                },
              ]),
              guarded('audit.read', [
                {
                  path: 'audit-logs',
                  handle: { crumb: 'Audit log' },
                  lazy: () => import('@/features/audit/pages/audit-page'),
                },
              ]),
              { path: '*', handle: { crumb: 'Not found' }, Component: NotFoundPage },
            ],
          },
        ],
      },
    ],
  },
];
