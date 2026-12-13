import { focusManager, type QueryClient } from '@tanstack/react-query';
import { accountQueryKeys } from '@/shared/api/query-client';

export function workoutExportScope(client: QueryClient, owner: string, signal: AbortSignal) {
  const key = accountQueryKeys.me(owner);
  const lookup = () => client.getQueryCache().find({ queryKey: key, exact: true });
  const epoch = lookup();
  return () =>
    !signal.aborted &&
    focusManager.isFocused() &&
    !!epoch &&
    epoch === lookup() &&
    client.getQueryData<{ id: string }>(key)?.id === owner;
}
