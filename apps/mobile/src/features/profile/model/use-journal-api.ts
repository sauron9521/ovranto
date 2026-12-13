import { useLayoutEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { journalApi, type JournalSession } from './measurement-api';

export const journalKey = (owner: string) => ['account', owner, 'measurements'] as const;
export const summaryKey = (owner: string) => [...journalKey(owner), 'summary', '30d'] as const;

export function useJournalApi({ owner, getScopedApi, signOut }: JournalSession) {
  const client = useQueryClient();
  const api = useMemo(
    () => journalApi(client, { owner, getScopedApi, signOut }),
    [client, owner, getScopedApi, signOut],
  );
  useLayoutEffect(() => api.attach(), [api]);
  return api;
}
