import { pino, type Logger } from 'pino';

export function createLogger(nodeEnv: 'development' | 'test' | 'production'): Logger {
  return pino({ level: nodeEnv === 'test' ? 'silent' : 'info' });
}
