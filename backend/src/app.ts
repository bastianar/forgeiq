import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import type { Logger } from 'pino';
import type { Env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { requestLogger } from './middleware/request-logger.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { inventoryRouter } from './modules/inventory/inventory.routes.js';
import { masterDataRouter } from './modules/master-data/master-data.routes.js';
import { procurementRouter } from './modules/procurement/procurement.routes.js';
import { productionRouter } from './modules/production/production.routes.js';
import { maintenanceRouter } from './modules/maintenance/maintenance.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { qualityRouter } from './modules/quality/quality.routes.js';
import { userRouter } from './modules/users/user.routes.js';
import type { Database } from './shared/db/prisma.js';
import { createLogger } from './shared/utils/logger.js';

export interface AppDependencies {
  env: Env;
  db: Database;
  logger?: Logger;
}

export function createApp({
  env,
  db,
  logger = createLogger(env.NODE_ENV),
}: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(requestLogger(logger));
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  app.use(
    cors({
      origin: env.FRONTEND_URL,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Authorization', 'Content-Type', 'X-CSRF-Token'],
      // Downloads carry their file name here.
      exposedHeaders: ['Content-Disposition'],
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api/v1/health', healthRouter(db));
  app.use('/api/v1/auth', authRouter(db, env));
  app.use('/api/v1/audit-logs', auditRouter(db, env));
  app.use('/api/v1', userRouter(db, env));
  app.use('/api/v1', masterDataRouter(db, env));
  app.use('/api/v1', inventoryRouter(db, env));
  app.use('/api/v1', procurementRouter(db, env));
  app.use('/api/v1', productionRouter(db, env));
  app.use('/api/v1', qualityRouter(db, env));
  app.use('/api/v1', maintenanceRouter(db, env));
  app.use('/api/v1', reportsRouter(db, env));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
