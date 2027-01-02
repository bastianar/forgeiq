import type { RouteObject } from 'react-router';
import { LoadingState } from '@/components/feedback/states';
import { AppLayout } from '@/components/layout/app-layout';
import { RequireAuth, RequirePermission } from '@/features/auth/components/guards';
import { BOMS, RESOURCES, type ResourceConfig } from '@/features/master-data/resources';
import { NotFoundPage, RouteErrorPage } from '@/routes/error-pages';

const guarded = (permission: string | string[], children: RouteObject[]): RouteObject => ({
  element: <RequirePermission permission={permission} />,
  children,
});

const listPage = (resource: ResourceConfig) => async () => {
  const { ResourceListPage } = await import('@/features/master-data/pages/resource-list-page');
  return { Component: () => <ResourceListPage resource={resource} /> };
};
const formPage = (resource: ResourceConfig) => async () => {
  const { ResourceFormPage } = await import('@/features/master-data/pages/resource-form-page');
  return { Component: () => <ResourceFormPage resource={resource} /> };
};

/** List, create and detail pages of one master data resource. */
const resourceRoutes = (
  resource: ResourceConfig,
  form: (config: ResourceConfig) => NonNullable<RouteObject['lazy']> = formPage,
): RouteObject =>
  guarded(resource.read, [
    {
      path: resource.path.slice(1),
      handle: { crumb: resource.title },
      children: [
        { index: true, lazy: listPage(resource) },
        { path: 'new', handle: { crumb: `New ${resource.singular}` }, lazy: form(resource) },
        { path: ':id', handle: { crumb: 'Details' }, lazy: form(resource) },
      ],
    },
  ]);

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
              ...Object.values(RESOURCES).map((resource) => resourceRoutes(resource)),
              resourceRoutes(
                BOMS,
                () => () => import('@/features/master-data/pages/bom-form-page'),
              ),
              guarded('employees.read', [
                {
                  path: 'shift-assignments',
                  handle: { crumb: 'Shift assignments' },
                  lazy: () => import('@/features/master-data/pages/shift-assignments-page'),
                },
              ]),
              guarded('inventory.read', [
                {
                  path: 'inventory',
                  handle: { crumb: 'Inventory' },
                  children: [
                    {
                      index: true,
                      lazy: () => import('@/features/inventory/pages/overview-page'),
                    },
                  ],
                },
                {
                  path: 'inventory/balances',
                  handle: { crumb: 'Balances' },
                  lazy: () => import('@/features/inventory/pages/balances-page'),
                },
                {
                  path: 'inventory/transactions',
                  handle: { crumb: 'Transactions' },
                  lazy: () => import('@/features/inventory/pages/transactions-page'),
                },
                {
                  path: 'inventory/reservations',
                  handle: { crumb: 'Reservations' },
                  lazy: () => import('@/features/inventory/pages/reservations-page'),
                },
                {
                  path: 'inventory/operations',
                  handle: { crumb: 'Stock operations' },
                  lazy: () => import('@/features/inventory/pages/operations-page'),
                },
              ]),
              guarded(
                ['procurement.read', 'procurement.request'],
                [
                  {
                    path: 'procurement/requisitions',
                    handle: { crumb: 'Requisitions' },
                    lazy: () => import('@/features/procurement/pages/requisitions-page'),
                  },
                  {
                    path: 'procurement/requisitions/:id',
                    handle: { crumb: 'Requisition' },
                    lazy: () => import('@/features/procurement/pages/requisition-page'),
                  },
                ],
              ),
              guarded(
                ['procurement.request', 'procurement.update'],
                [
                  {
                    path: 'procurement/requisitions/new',
                    handle: { crumb: 'New requisition' },
                    lazy: () => import('@/features/procurement/pages/requisition-form-page'),
                  },
                  {
                    path: 'procurement/requisitions/:id/edit',
                    handle: { crumb: 'Edit requisition' },
                    lazy: () => import('@/features/procurement/pages/requisition-form-page'),
                  },
                ],
              ),
              guarded('procurement.read', [
                {
                  path: 'procurement/orders',
                  handle: { crumb: 'Purchase orders' },
                  lazy: () => import('@/features/procurement/pages/orders-page'),
                },
                {
                  path: 'procurement/orders/:id',
                  handle: { crumb: 'Purchase order' },
                  lazy: () => import('@/features/procurement/pages/order-page'),
                },
                {
                  path: 'procurement/receipts',
                  handle: { crumb: 'Goods receipts' },
                  lazy: () => import('@/features/procurement/pages/receipts-page'),
                },
                {
                  path: 'procurement/receipts/:id',
                  handle: { crumb: 'Goods receipt' },
                  lazy: () => import('@/features/procurement/pages/receipt-page'),
                },
              ]),
              guarded(
                ['procurement.create', 'procurement.update'],
                [
                  {
                    path: 'procurement/orders/new',
                    handle: { crumb: 'New purchase order' },
                    lazy: () => import('@/features/procurement/pages/order-form-page'),
                  },
                  {
                    path: 'procurement/orders/:id/edit',
                    handle: { crumb: 'Edit purchase order' },
                    lazy: () => import('@/features/procurement/pages/order-form-page'),
                  },
                ],
              ),
              guarded('production.read', [
                {
                  path: 'production/orders',
                  handle: { crumb: 'Production orders' },
                  lazy: () => import('@/features/production/pages/orders-page'),
                },
                {
                  path: 'production/orders/:id',
                  handle: { crumb: 'Production order' },
                  lazy: () => import('@/features/production/pages/order-page'),
                },
                {
                  path: 'production/schedules',
                  handle: { crumb: 'Line schedules' },
                  lazy: () => import('@/features/production/pages/schedules-page'),
                },
                {
                  path: 'production/schedules/:id',
                  handle: { crumb: 'Line schedule' },
                  lazy: () => import('@/features/production/pages/schedule-page'),
                },
                {
                  path: 'production/batches/:id',
                  handle: { crumb: 'Batch' },
                  lazy: () => import('@/features/production/pages/batch-page'),
                },
              ]),
              guarded(
                ['production.create', 'production.update'],
                [
                  {
                    path: 'production/orders/new',
                    handle: { crumb: 'New production order' },
                    lazy: () => import('@/features/production/pages/order-form-page'),
                  },
                  {
                    path: 'production/orders/:id/edit',
                    handle: { crumb: 'Edit production order' },
                    lazy: () => import('@/features/production/pages/order-form-page'),
                  },
                ],
              ),
              guarded('production.plan', [
                {
                  path: 'production/schedules/new',
                  handle: { crumb: 'New schedule' },
                  lazy: () => import('@/features/production/pages/schedule-form-page'),
                },
              ]),
              guarded('quality.read', [
                {
                  path: 'quality/batches',
                  handle: { crumb: 'Batches' },
                  lazy: () => import('@/features/quality/pages/batches-page'),
                },
                {
                  path: 'quality/inspections',
                  handle: { crumb: 'Inspections' },
                  lazy: () => import('@/features/quality/pages/inspections-page'),
                },
                {
                  path: 'quality/inspections/:id',
                  handle: { crumb: 'Inspection' },
                  lazy: () => import('@/features/quality/pages/inspection-page'),
                },
                {
                  path: 'quality/analysis',
                  handle: { crumb: 'Defect analysis' },
                  lazy: () => import('@/features/quality/pages/analysis-page'),
                },
                {
                  path: 'quality/actions',
                  handle: { crumb: 'Corrective actions' },
                  lazy: () => import('@/features/quality/pages/actions-page'),
                },
              ]),
              guarded('quality.inspect', [
                {
                  path: 'quality/inspections/new',
                  handle: { crumb: 'New inspection' },
                  lazy: () => import('@/features/quality/pages/inspection-form-page'),
                },
                {
                  path: 'quality/inspections/:id/edit',
                  handle: { crumb: 'Edit inspection' },
                  lazy: () => import('@/features/quality/pages/inspection-form-page'),
                },
              ]),
              guarded('maintenance.read', [
                {
                  path: 'maintenance/status',
                  handle: { crumb: 'Machine status' },
                  lazy: () => import('@/features/maintenance/pages/status-page'),
                },
                {
                  path: 'maintenance/status/:id',
                  handle: { crumb: 'Machine' },
                  lazy: () => import('@/features/maintenance/pages/machine-page'),
                },
                {
                  path: 'maintenance/work-orders',
                  handle: { crumb: 'Work orders' },
                  lazy: () => import('@/features/maintenance/pages/work-orders-page'),
                },
                {
                  path: 'maintenance/work-orders/:id',
                  handle: { crumb: 'Work order' },
                  lazy: () => import('@/features/maintenance/pages/work-order-page'),
                },
                {
                  path: 'maintenance/downtime',
                  handle: { crumb: 'Downtime' },
                  lazy: () => import('@/features/maintenance/pages/downtime-page'),
                },
              ]),
              guarded('maintenance.create', [
                {
                  path: 'maintenance/work-orders/new',
                  handle: { crumb: 'New work order' },
                  lazy: () => import('@/features/maintenance/pages/work-order-form-page'),
                },
              ]),
              guarded('maintenance.manage', [
                {
                  path: 'maintenance/downtime/new',
                  handle: { crumb: 'Record downtime' },
                  lazy: () => import('@/features/maintenance/pages/downtime-form-page'),
                },
              ]),
              guarded('analytics.read', [
                {
                  path: 'analytics/oee',
                  handle: { crumb: 'OEE' },
                  lazy: () => import('@/features/reports/pages/oee-page'),
                },
              ]),
              guarded('ai.chat', [
                {
                  path: 'assistant',
                  handle: { crumb: 'AI Assistant' },
                  lazy: () => import('@/features/ai/assistant-page'),
                },
              ]),
              guarded('reports.read', [
                {
                  path: 'reports',
                  handle: { crumb: 'Reports' },
                  lazy: () => import('@/features/reports/pages/reports-page'),
                },
              ]),
              guarded('procurement.receive', [
                {
                  path: 'procurement/receipts/new',
                  handle: { crumb: 'Receive goods' },
                  lazy: () => import('@/features/procurement/pages/receipt-form-page'),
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
