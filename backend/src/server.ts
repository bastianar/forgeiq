import 'dotenv/config';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createDatabase } from './shared/db/prisma.js';
import { createLogger } from './shared/utils/logger.js';

const env = parseEnv(process.env);
const logger = createLogger(env.NODE_ENV);
const db = createDatabase(env.DATABASE_URL);

createApp({ env, db, logger }).listen(env.PORT, (error) => {
  if (error) throw error;
  logger.info(`ForgeIQ backend listening on port ${env.PORT}`);
});
