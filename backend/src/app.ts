import express, { type Express } from 'express';
import type { Logger } from 'pino';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { requestLogger } from './middleware/request-logger.js';
import { healthRouter } from './modules/health/health.routes.js';
import { createLogger } from './shared/utils/logger.js';

export function createApp(logger: Logger = createLogger('test')): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestLogger(logger));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api/v1/health', healthRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
