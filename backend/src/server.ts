import 'dotenv/config';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createLogger } from './shared/utils/logger.js';

const env = parseEnv(process.env);
const logger = createLogger(env.NODE_ENV);

createApp(logger).listen(env.PORT, (error) => {
  if (error) throw error;
  logger.info(`ForgeIQ backend listening on port ${env.PORT}`);
});
