import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { authenticate, currentUser, requirePermission } from '../../middleware/authenticate.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { PermissionKey } from '../../shared/constants/permissions.js';
import type { Database } from '../../shared/db/prisma.js';
import { forbidden } from '../../shared/db/workflow.js';
import { paginationShape } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import { recordAudit } from '../audit/audit.service.js';
import { date, id } from '../master-data/fields.js';
import { invalid } from '../master-data/references.js';
import { analyse } from '../quality/disposition.service.js';
import * as summaries from './domain-summaries.js';
import { describePeriod, resolvePeriod, type Period } from './period.js';
import { achievement, calculateOee, loadShifts, trend } from './production-kpi.js';
import { percent, unavailable } from './kpi.js';
import { REPORTS, sortRows, toCsv, type Report, type ReportType } from './report.service.js';
import { recentActivities } from './activity.service.js';

const periodShape = { from: date.optional(), to: date.optional() };
const query = z.strictObject({
  ...periodShape,
  productionLineId: id.optional(),
  warehouseId: id.optional(),
});
type Query = z.infer<typeof query>;

const reportShape = {
  ...periodShape,
  search: z.string().trim().max(100).optional(),
  sortBy: z.string().max(40).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
};
const reportQuery = z.strictObject({ ...paginationShape, ...reportShape });
const exportQuery = z.strictObject(reportShape);
const reportTypes = Object.keys(REPORTS) as [ReportType, ...ReportType[]];
const typeParams = z.strictObject({ reportType: z.enum(reportTypes) });

/** Each dashboard section and the permission that opens it. */
const SECTIONS = {
  production: 'production.read',
  inventory: 'inventory.read',
  quality: 'quality.read',
  maintenance: 'maintenance.read',
  procurement: 'procurement.read',
  employees: 'employees.read',
} as const satisfies Record<string, PermissionKey>;
type Section = keyof typeof SECTIONS;

/** OEE is built from all three of these. */
const OEE_DOMAINS: PermissionKey[] = ['production.read', 'maintenance.read', 'quality.read'];

export function reportsRouter(db: Database, env: Env): Router {
  const router = Router();
  const auth = authenticate(db, env.JWT_ACCESS_SECRET);
  const may = (...permissions: PermissionKey[]) => [
    auth,
    ...permissions.map((permission) => requirePermission(permission)),
  ];
  const holds = (res: Response, permissions: PermissionKey[]) =>
    permissions.every((permission) => currentUser(res).permissions.includes(permission));

  async function production(period: Period, productionLineId?: string) {
    const shifts = await loadShifts(db, { period, productionLineId });
    const orders = await db.productionOrder.groupBy({
      by: ['status'],
      where: {
        plannedStartDate: { gte: period.from, lte: period.to },
        ...(productionLineId && { productionLineId }),
      },
      _count: true,
    });
    return {
      ...achievement(shifts),
      trend: trend(shifts),
      ordersByStatus: Object.fromEntries(orders.map((row) => [row.status, row._count])),
    };
  }

  async function quality(period: Period, productionLineId?: string) {
    const { passed, failed, byCategory } = await analyse(db, period, productionLineId);
    const decided = passed.plus(failed);
    const rate = (part: typeof passed) =>
      decided.isZero()
        ? unavailable('No output of this period has a final QC disposition')
        : percent(part.dividedBy(decided));
    return {
      passed: passed.toString(),
      failed: failed.toString(),
      passRate: rate(passed),
      defectRate: rate(failed),
      byCategory,
    };
  }

  const load: Record<Section, (q: Query, period: Period) => Promise<object>> = {
    production: (q, period) => production(period, q.productionLineId),
    inventory: (q) => summaries.inventorySummary(db, q.warehouseId),
    quality: (q, period) => quality(period, q.productionLineId),
    maintenance: (q, period) => summaries.maintenanceSummary(db, period, q.productionLineId),
    procurement: (_q, period) => summaries.procurementSummary(db, period),
    employees: () => summaries.employeeSummary(db),
  };

  const input = <Q>(res: Response) =>
    validatedInput<{ query: Q; params: { reportType: ReportType }; body: unknown }>(res);
  const periodOf = (res: Response) => resolvePeriod(input<Query>(res).query);

  const dashboard = '/dashboard';
  router.get(
    `${dashboard}/summary`,
    ...may('dashboard.read'),
    validate({ query }),
    async (_req, res) => {
      const period = periodOf(res);
      const q = input<Query>(res).query;
      const sections: Record<string, object> = {};
      for (const [section, permission] of Object.entries(SECTIONS)) {
        if (holds(res, [permission])) {
          sections[section] = await load[section as Section](q, period);
        }
      }
      if (holds(res, OEE_DOMAINS)) {
        sections.oee = await calculateOee(db, {
          period,
          productionLineId: q.productionLineId,
        });
      }
      sendSuccess(res, { period: describePeriod(period), sections }, 'Dashboard');
    },
  );
  for (const [section, permission] of Object.entries(SECTIONS)) {
    router.get(
      `${dashboard}/${section}`,
      ...may('dashboard.read', permission),
      validate({ query }),
      async (_req, res) => {
        const period = periodOf(res);
        const data = await load[section as Section](input<Query>(res).query, period);
        sendSuccess(res, { period: describePeriod(period), ...data }, 'Dashboard');
      },
    );
  }
  router.get(`${dashboard}/recent-activities`, ...may('dashboard.read'), async (_req, res) => {
    sendSuccess(res, await recentActivities(db, currentUser(res).permissions), 'Recent activity');
  });

  router.get(
    '/analytics/oee',
    ...may('analytics.read', ...OEE_DOMAINS),
    validate({ query }),
    async (_req, res) => {
      const period = periodOf(res);
      const { productionLineId } = input<Query>(res).query;
      const result = await calculateOee(db, { period, productionLineId });
      sendSuccess(res, { period: describePeriod(period), ...result }, 'OEE');
    },
  );
  router.get(
    '/analytics/production-trends',
    ...may('analytics.read', 'production.read'),
    validate({ query }),
    async (_req, res) => {
      const period = periodOf(res);
      const { productionLineId } = input<Query>(res).query;
      const shifts = await loadShifts(db, { period, productionLineId });
      sendSuccess(
        res,
        { period: describePeriod(period), ...achievement(shifts), days: trend(shifts) },
        'Production trend',
      );
    },
  );
  router.get(
    '/analytics/defect-analysis',
    ...may('analytics.read', 'quality.read'),
    validate({ query }),
    async (_req, res) => {
      const period = periodOf(res);
      const { productionLineId } = input<Query>(res).query;
      sendSuccess(
        res,
        { period: describePeriod(period), ...(await quality(period, productionLineId)) },
        'Defect analysis',
      );
    },
  );
  router.get(
    '/analytics/inventory-turnover',
    ...may('analytics.read', 'inventory.read'),
    validate({ query }),
    async (_req, res) => {
      const period = describePeriod(periodOf(res));
      sendSuccess(res, { period, currency: 'IDR', ...summaries.turnover() }, 'Inventory turnover');
    },
  );

  /** The rows of one report, after checking the sort column against its own list. */
  async function rowsFor(res: Response, report: Report, filters: z.infer<typeof exportQuery>) {
    const sortBy = filters.sortBy ?? report.columns[0]!.key;
    if (!report.columns.some((column) => column.key === sortBy)) {
      throw invalid('sortBy', 'Choose a column of this report');
    }
    const period = resolvePeriod(filters);
    const rows = await report.load(db, { period, search: filters.search });
    return {
      period: report.dated ? describePeriod(period) : null,
      rows: sortRows(report, rows, sortBy, filters.sortOrder),
    };
  }

  for (const [type, report] of Object.entries(REPORTS) as [ReportType, Report][]) {
    router.get(
      `/reports/${type}`,
      ...may('reports.read', report.permission),
      validate({ query: reportQuery }),
      async (_req, res) => {
        const { page, limit, ...filters } = input<z.infer<typeof reportQuery>>(res).query;
        const { rows, period } = await rowsFor(res, report, filters);
        res.json({
          success: true,
          message: 'Report',
          data: rows.slice((page - 1) * limit, page * limit),
          meta: {
            page,
            limit,
            totalRecords: rows.length,
            totalPages: Math.ceil(rows.length / limit),
            period,
            currency: 'IDR',
            timezone: 'Asia/Jakarta',
            columns: report.columns,
          },
        });
      },
    );
  }

  router.get(
    '/reports/:reportType/export',
    auth,
    requirePermission('reports.export'),
    validate({ params: typeParams, query: exportQuery }),
    async (req: Request, res: Response) => {
      const type = input(res).params.reportType;
      const report: Report = REPORTS[type];
      if (!holds(res, [report.permission])) throw forbidden();
      const { rows, period } = await rowsFor(
        res,
        report,
        input<z.infer<typeof exportQuery>>(res).query,
      );
      await recordAudit(db, req, {
        userId: currentUser(res).id,
        action: 'EXPORT',
        module: type,
        entityType: 'report',
        newValue: { type, rows: rows.length, ...(period && { from: period.from, to: period.to }) },
      });
      const suffix = period ? `${period.from}_${period.to}` : new Date().toISOString().slice(0, 10);
      res
        .type('text/csv; charset=utf-8')
        .attachment(`forgeiq-${type}-${suffix}.csv`)
        // The byte order mark lets spreadsheets read the file as UTF-8.
        .send(`\uFEFF${toCsv(report, rows)}`);
    },
  );

  return router;
}
