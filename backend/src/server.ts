import 'dotenv/config';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';

const env = parseEnv(process.env);

createApp().listen(env.PORT, (error) => {
  if (error) throw error;
  process.stdout.write(`ForgeIQ backend listening on port ${env.PORT}\n`);
});
