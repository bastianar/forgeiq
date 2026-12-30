import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { FormError } from '@/components/feedback/form-message';
import { ErrorState, LoadingState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { TextareaField } from '@/components/ui/field';
import { humanize } from '@/features/inventory/inventory';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';
import { apiRequest, toApiError } from '@/services/api-client';

/** Colours follow UI_UX_GUIDELINES.md; the text always carries the meaning. */
const TONES: Record<string, string> = {
  PENDING: 'border-amber-600 text-amber-800 dark:text-amber-300',
  OPEN: 'border-amber-600 text-amber-800 dark:text-amber-300',
  PARTIALLY_PASSED: 'border-amber-600 text-amber-800 dark:text-amber-300',
  REWORK_REQUIRED: 'border-amber-600 text-amber-800 dark:text-amber-300',
  PASSED: 'border-green-600 text-green-800 dark:text-green-300',
  FAILED: 'border-red-600 text-red-800 dark:text-red-300',
  PENDING_APPROVAL: 'border-amber-600 text-amber-800 dark:text-amber-300',
  PARTIALLY_RECEIVED: 'border-amber-600 text-amber-800 dark:text-amber-300',
  CLOSED_SHORT: 'border-amber-600 text-amber-800 dark:text-amber-300',
  APPROVED: 'border-green-600 text-green-800 dark:text-green-300',
  COMPLETED: 'border-green-600 text-green-800 dark:text-green-300',
  CONFIRMED: 'border-green-600 text-green-800 dark:text-green-300',
  PLANNED: 'border-blue-600 text-blue-800 dark:text-blue-300',
  IN_PROGRESS: 'border-amber-600 text-amber-800 dark:text-amber-300',
  OPERATIONAL: 'border-green-600 text-green-800 dark:text-green-300',
  IDLE: 'border-blue-600 text-blue-800 dark:text-blue-300',
  MAINTENANCE: 'border-amber-600 text-amber-800 dark:text-amber-300',
  BREAKDOWN: 'border-red-600 text-red-800 dark:text-red-300',
  SENT: 'border-blue-600 text-blue-800 dark:text-blue-300',
  REJECTED: 'border-red-600 text-red-800 dark:text-red-300',
  CANCELLED: 'border-red-600 text-red-800 dark:text-red-300',
};

export function Badge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        'inline-block rounded-full border border-border px-2 text-xs font-medium whitespace-nowrap',
        TONES[status],
      )}
    >
      {humanize(status)}
    </span>
  );
}

export const linkClass = 'font-medium underline underline-offset-4';

export function RecordLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={linkClass}>
      {children}
    </Link>
  );
}

export function useRecord<T>(path: string, id: string | undefined) {
  return useQuery({
    // The first path segment is the cache domain: /production/orders → production.
    queryKey: queryKeys.list(path.split('/')[1]!, path, { id }),
    queryFn: () => apiRequest<T>({ url: `${path}/${id}` }),
    enabled: id !== undefined,
    refetchOnMount: 'always',
  });
}

export function Pending({ query }: { query: { error: unknown; refetch: () => unknown } }) {
  return query.error ? (
    <ErrorState
      description={toApiError(query.error).message}
      onRetry={() => void query.refetch()}
    />
  ) : (
    <LoadingState label="Loading" />
  );
}

export function Details({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <Card>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted">{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export interface Action {
  label: string;
  /** API path the request goes to. */
  url: string;
  method?: 'POST' | 'PATCH';
  confirm: string;
  /** Asks for a reason; `required` refuses an empty one. */
  reason?: 'optional' | 'required';
  /** Sent with the request. */
  data?: object;
}

/** Status changes of one record, each confirmed first. */
export function Actions({ actions, children }: { actions: Action[]; children?: ReactNode }) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: Action) {
    setBusy(true);
    setFailure(null);
    try {
      await apiRequest({
        method: action.method ?? 'POST',
        url: action.url,
        data: {
          ...action.data,
          ...(action.reason && reason.trim() && { reason: reason.trim() }),
        },
      });
    } catch (error) {
      setFailure(error);
    } finally {
      // The record may have changed even when the request failed.
      await Promise.all(
        ['procurement', 'production', 'quality', 'inventory', 'maintenance'].map((domain) =>
          queryClient.invalidateQueries({ queryKey: queryKeys.all(domain) }),
        ),
      );
      setBusy(false);
    }
  }

  return (
    <div className="my-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {children}
        {actions.map((action) => (
          <Button
            key={action.label}
            variant="outline"
            disabled={busy}
            onClick={() => {
              setReason('');
              setMissing(false);
              setPending(action);
            }}
          >
            {action.label}
          </Button>
        ))}
      </div>
      <FormError error={failure} />
      <ConfirmDialog
        open={pending !== null}
        title={pending ? `${pending.label}?` : ''}
        confirmLabel="Confirm"
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (!pending) return;
          if (pending.reason === 'required' && !reason.trim()) {
            setMissing(true);
            return;
          }
          setPending(null);
          void run(pending);
        }}
      >
        <p>{pending?.confirm}</p>
        {pending?.reason && (
          <div className="mt-3">
            <TextareaField
              label="Reason"
              required={pending.reason === 'required'}
              maxLength={500}
              value={reason}
              error={missing && !reason.trim() ? 'Enter a reason' : undefined}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
