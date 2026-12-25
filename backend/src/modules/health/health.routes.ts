import { Router } from 'express';
import { sendSuccess } from '../../shared/utils/respond.js';

export interface HealthStatus {
  status: 'ok';
  dependencies: {
    /** The database is introduced in Phase 2; it is not checked yet. */
    database: 'not_configured';
  };
}

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  const health: HealthStatus = { status: 'ok', dependencies: { database: 'not_configured' } };
  res.set('Cache-Control', 'no-store');
  sendSuccess(res, health, 'Service is healthy');
});
