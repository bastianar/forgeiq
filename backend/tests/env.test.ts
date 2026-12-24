import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';

describe('parseEnv', () => {
  it('applies the documented v1 defaults', () => {
    expect(parseEnv({})).toMatchObject({ APP_TIMEZONE: 'Asia/Jakarta', APP_CURRENCY: 'IDR' });
  });

  it('names the invalid variable without printing its value', () => {
    expect(() => parseEnv({ PORT: 'secret-value' })).toThrow(/PORT/);
    expect(() => parseEnv({ PORT: 'secret-value' })).not.toThrow(/secret-value/);
  });
});
