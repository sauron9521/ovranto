import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  useQuery,
  useQueryClient,
  useMutation,
  onlineManager,
  focusManager,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { useAthleteWorkoutSession } from './workout-calendar-query';
import { accountQueryKeys } from '@/shared/api/query-client';
import { retainPrivateReadDenial } from '@/shared/api/api-error-policy';
import {
  captureTemplateScope,
  readReceivedShares,
  readReceivedTemplate,
  createTemplateAttempts,
  type ApplyResult,
} from './received-template-api';
import { uuid } from '../lib/received-template';

const attempts = createTemplateAttempts();
const subscribeOnline = (notify: () => void) => onlineManager.subscribe(notify);
const subscribeFocus = (notify: () => void) => focusManager.subscribe(notify);
export function useAvailable() {
  const online = useSyncExternalStore(
    subscribeOnline,
    () => onlineManager.isOnline(),
    () => true,
  );
  const focused = useSyncExternalStore(
    subscribeFocus,
    () => focusManager.isFocused(),
    () => true,
  );
  return online && focused;
}
export function useScope() {
  const { account, allowed, getScopedApi, signOut } = useAthleteWorkoutSession(),
    client = useQueryClient();
  return useMemo(
    () =>
      account && allowed
        ? captureTemplateScope(client, account.id, { getScopedApi, signOut })
        : null,
    [account, allowed, client, getScopedApi, signOut],
  );
}
export const templateReadOptions = {
  retry: false,
  staleTime: 0,
  gcTime: 0,
  refetchInterval: false,
  refetchOnReconnect: 'always',
  refetchOnWindowFocus: 'always',
} as const;
// Check the current cache, not an observer snapshot captured before a refetch or denial.
export function readyTemplateData<T>(client: QueryClient, key: QueryKey): T | undefined {
  const state = client.getQueryState<T>(key);
  return state?.status === 'success' && state.fetchStatus === 'idle' ? state.data : undefined;
}
export function useReceivedTemplates(page: number) {
  const available = useAvailable();
  const scope = useScope(),
    client = useQueryClient(),
    owner = scope?.ownerId ?? 'signed-out';
  const key = useMemo(() => ['account', owner, 'received-templates', page] as const, [owner, page]);
  const query = useQuery({
    ...templateReadOptions,
    queryKey: key,
    enabled: !!scope,
    queryFn: ({ signal }) =>
      retainPrivateReadDenial(client.getQueryState(key)?.error, () =>
        readReceivedShares(scope!, page, signal),
      ),
  });
  useFocusEffect(
    useCallback(() => {
      if (scope?.isCurrent())
        void client.invalidateQueries({ queryKey: key, exact: true }, { cancelRefetch: false });
    }, [scope, client, key]),
  );
  return { query, scope, available };
}
export function useReceivedTemplate(id: string) {
  const available = useAvailable();
  const scope = useScope(),
    client = useQueryClient(),
    owner = scope?.ownerId ?? 'signed-out';
  const key = useMemo(() => ['account', owner, 'received-template', id] as const, [owner, id]);
  const query = useQuery({
    ...templateReadOptions,
    queryKey: key,
    enabled: !!scope && uuid.safeParse(id).success,
    queryFn: ({ signal }) =>
      retainPrivateReadDenial(client.getQueryState(key)?.error, () =>
        readReceivedTemplate(scope!, id, signal),
      ),
  });
  useFocusEffect(
    useCallback(() => {
      if (scope?.isCurrent())
        void client.invalidateQueries({ queryKey: key, exact: true }, { cancelRefetch: false });
    }, [scope, client, key]),
  );
  const mutation = useApplyTemplate(scope, id, 'received');
  return { query, mutation, scope, available };
}

export function useApplyTemplate(
  scope: ReturnType<typeof useScope>,
  id: string,
  source: 'own' | 'received',
) {
  const client = useQueryClient(),
    owner = scope?.ownerId ?? 'signed-out';
  const mutation = useMutation({
    mutationFn: async (revision: string): Promise<ApplyResult> => {
      if (!scope?.isCurrent()) return { kind: 'session_changed' };
      if (!onlineManager.isOnline()) return { kind: 'offline' };
      const key = ['account', owner, source + '-template', id];
      if (readyTemplateData<{ revision: string }>(client, key)?.revision !== revision)
        return { kind: 'conflict' };
      return attempts.apply(scope, id, revision, randomUUID, source);
    },
    networkMode: 'always',
    retry: false,
    onSuccess: (result) => {
      if (result.kind === 'saved' && scope?.isCurrent())
        void client.invalidateQueries({ queryKey: accountQueryKeys.workouts(owner) });
    },
  });
  return mutation;
}
