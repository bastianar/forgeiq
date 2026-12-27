import { CircleAlert, CircleCheck } from 'lucide-react';
import { toApiError } from '@/services/api-client';

export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  const { message, details } = toApiError(error);
  const reasons = Array.isArray(details)
    ? (details as { field?: string; message?: string }[]).flatMap(({ field, message: reason }) =>
        reason && reason !== message ? [`${field?.replace(/^body\./, '') ?? ''}: ${reason}`] : [],
      )
    : [];
  return (
    <p role="alert" className="flex items-start gap-2 text-sm text-danger">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        {message}
        {reasons.map((reason) => (
          <span key={reason} className="block">
            {reason}
          </span>
        ))}
      </span>
    </p>
  );
}

export function SuccessMessage({ show, children }: { show: boolean; children: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm">
      {show && (
        <>
          <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-primary" />
          {children}
        </>
      )}
    </p>
  );
}
