import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';

const required = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/forgeiq',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('parseEnv', () => {
  it('applies the documented v1 defaults', () => {
    expect(parseEnv(required)).toMatchObject({
      APP_TIMEZONE: 'Asia/Jakarta',
      APP_CURRENCY: 'IDR',
      FRONTEND_URL: ['http://localhost:5173'],
    });
  });

  it('requires strong, different secrets', () => {
    expect(() => parseEnv({ ...required, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS/);
    expect(() => parseEnv({ ...required, JWT_REFRESH_SECRET: 'a'.repeat(32) })).toThrow(
      /JWT_REFRESH/,
    );
  });

  it('names the invalid variable without printing its value', () => {
    expect(() => parseEnv({ ...required, PORT: 'secret-value' })).toThrow(/PORT/);
    expect(() => parseEnv({ ...required, PORT: 'secret-value' })).not.toThrow(/secret-value/);
  });
});
