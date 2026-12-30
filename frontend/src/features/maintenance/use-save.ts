import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

/** Sends a change and refreshes every maintenance view, successful or not. */
export function useSave() {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  async function save<T>(method: 'POST' | 'PATCH', url: string, data: object): Promise<T | null> {
    setBusy(true);
    setFailure(null);
    try {
      return await apiRequest<T>({ method, url, data });
    } catch (error) {
      setFailure(error);
      return null;
    } finally {
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('maintenance') });
      setBusy(false);
    }
  }
  return { save, failure, busy };
}
