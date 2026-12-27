import { humanize, type Status } from '@/features/inventory/inventory';
import { cn } from '@/lib/utils';

/** Colours follow UI_UX_GUIDELINES.md; the text always carries the meaning. */
const TONES: Record<Status, string> = {
  AVAILABLE: 'border-green-600 text-green-800 dark:text-green-300',
  WORK_IN_PROGRESS: 'border-blue-600 text-blue-800 dark:text-blue-300',
  QC_HOLD: 'border-amber-600 text-amber-800 dark:text-amber-300',
  QUARANTINED: 'border-red-600 text-red-800 dark:text-red-300',
  REWORK: 'border-orange-600 text-orange-800 dark:text-orange-300',
};

export function StatusBadge({ status }: { status: Status }) {
  return (
    <span
      className={cn(
        'inline-block rounded-full border px-2 text-xs font-medium whitespace-nowrap',
        TONES[status],
      )}
    >
      {humanize(status)}
    </span>
  );
}
