import { Router } from 'express';
import type { Env } from '../../config/env.js';
import type { Database } from '../../shared/db/prisma.js';
import { registerAssignmentRoutes } from './assignment.routes.js';
import { registerBomRoutes } from './bom.routes.js';
import { registerResource } from './resource.js';
import { RESOURCES } from './resources.js';

export function masterDataRouter(db: Database, env: Env): Router {
  const router = Router();
  for (const resource of RESOURCES) registerResource(router, db, env, resource);
  registerBomRoutes(router, db, env);
  registerAssignmentRoutes(router, db, env);
  return router;
}
