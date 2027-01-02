import { invalid } from '../master-data/references.js';
import { toDate } from '../master-data/fields.js';

export const BUSINESS_TIMEZONE = 'Asia/Jakarta';
const DAY = 86_400_000;
export const MAX_PERIOD_DAYS = 366;

/** Calendar dates in Asia/Jakarta, as the midnight UTC values DATE columns use. */
export interface Period {
  from: Date;
  to: Date;
}

/** Today in Jakarta, which keeps UTC+7 all year. */
export const businessToday = (now = new Date()) =>
  new Date(`${new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10)}T00:00:00.000Z`);

/** Without dates: the 30 days ending today. */
export function resolvePeriod(input: { from?: Date | undefined; to?: Date | undefined }): Period {
  const to = input.to ?? businessToday();
  const from = input.from ?? new Date(to.getTime() - 29 * DAY);
  if (from > to) throw invalid('from', 'The start date is after the end date');
  if ((to.getTime() - from.getTime()) / DAY >= MAX_PERIOD_DAYS) {
    throw invalid('from', `A period can cover at most ${MAX_PERIOD_DAYS} days`);
  }
  return { from, to };
}

/** The instants a period starts and ends in Jakarta. */
export const instants = ({ from, to }: Period) => ({
  start: new Date(`${toDate(from)}T00:00:00+07:00`),
  end: new Date(new Date(`${toDate(to)}T00:00:00+07:00`).getTime() + DAY),
});

export const describePeriod = (period: Period) => ({
  from: toDate(period.from),
  to: toDate(period.to),
  timezone: BUSINESS_TIMEZONE,
});
