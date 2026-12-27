import { Router } from 'express';
import type { Database } from '../../shared/db/prisma.js';
import type { SuccessEnvelope } from '../../shared/types/api.js';

export interface HealthStatus {
  status: 'ok' | 'degraded';
  dependencies: { database: 'up' | 'down' };
}

export function healthRouter(db: Database): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    let database: HealthStatus['dependencies']['database'] = 'up';
    try {
      await db.$queryRaw`SELECT 1`;
    } catch (error) {
      database = 'down';
      req.log.error({ err: error }, 'Database health check failed');
    }
    const healthy = database === 'up';
    const body: SuccessEnvelope<HealthStatus> = {
      success: true,
      message: healthy ? 'Service is healthy' : 'Service is degraded',
      data: { status: healthy ? 'ok' : 'degraded', dependencies: { database } },
    };
    res.set('Cache-Control', 'no-store');
    res.status(healthy ? 200 : 503).json(body);
  });

  return router;
}
