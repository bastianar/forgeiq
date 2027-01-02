import { Decimal } from '../inventory/ledger.js';

export type KpiStatus = 'AVAILABLE' | 'PROVISIONAL' | 'NOT_AVAILABLE';

export interface Kpi {
  /** A percentage with two decimals, or null when it cannot be calculated. */
  value: string | null;
  unit: '%';
  status: KpiStatus;
  reason?: string;
}

export const unavailable = (reason: string): Kpi => ({
  value: null,
  unit: '%',
  status: 'NOT_AVAILABLE',
  reason,
});

export const percent = (ratio: Decimal, provisional?: string): Kpi => ({
  value: ratio.times(100).toDecimalPlaces(2).toFixed(2),
  unit: '%',
  status: provisional ? 'PROVISIONAL' : 'AVAILABLE',
  ...(provisional && { reason: provisional }),
});
