import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FormError } from '@/components/feedback/form-message';
import { Button } from '@/components/ui/button';
import { humanize } from '@/features/inventory/inventory';
import { NEXT_STATUS, type CorrectiveAction } from '@/features/quality/quality';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

/** Buttons for the status changes an open corrective action allows. */
export function ActionControls({ action }: { action: CorrectiveAction }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  async function move(status: string) {
    setBusy(true);
    setFailure(null);
    try {
      await apiRequest({
        method: 'PATCH',
        url: `/quality/corrective-actions/${action.id}`,
        data: { status },
      });
    } catch (error) {
      setFailure(error);
    } finally {
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('quality') });
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-2">
        {NEXT_STATUS[action.status].map((status) => (
          <Button key={status} variant="outline" disabled={busy} onClick={() => void move(status)}>
            {status === 'IN_PROGRESS' ? 'Start' : status === 'COMPLETED' ? 'Complete' : 'Cancel'}
            <span className="sr-only"> ({humanize(action.status)} action)</span>
          </Button>
        ))}
      </div>
      <FormError error={failure} />
    </div>
  );
}
