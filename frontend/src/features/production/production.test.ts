import { describe, expect, it } from 'vitest';
import { clock, instant } from './production';

describe('plant times', () => {
  it('reads and writes Jakarta wall-clock time', () => {
    expect(instant('2027-01-04', '07:00')).toBe('2027-01-04T00:00:00.000Z');
    expect(clock('2027-01-04T00:00:00.000Z')).toBe('07:00');
  });

  it('wraps a night shift into the next day', () => {
    const start = instant('2027-01-04', '23:00');
    expect(instant('2027-01-04', '07:00', start)).toBe('2027-01-05T00:00:00.000Z');
    expect(instant('2027-01-04', '23:30', start)).toBe('2027-01-04T16:30:00.000Z');
  });
});
