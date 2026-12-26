import { CircleAlert, CircleCheck } from 'lucide-react';
import { toApiError } from '@/services/api-client';

export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="flex items-start gap-2 text-sm text-danger">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {toApiError(error).message}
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
