import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { focusManager, onlineManager, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';

import { useAuth } from '@/features/auth';
import { accountQueryKeys } from '@/shared/api/query-client';
import type { ExportFormat } from '@/shared/lib/export-file';
import { saveExport } from '@/shared/lib/save-export';
import { HistoryExportError, prepareWorkoutHistory } from '@/features/workouts';

export function useWorkoutExport(owner: string) {
  const { getScopedApi, signOut } = useAuth();
  const client = useQueryClient();
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<{ count: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cancel = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setProgress(null);
  }, []);
  useLayoutEffect(() => () => active.current?.abort(), []);
  useFocusEffect(useCallback(() => cancel, [cancel]));

  async function start(format: ExportFormat) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const key = accountQueryKeys.me(owner);
    const lookup = () => client.getQueryCache().find({ queryKey: key, exact: true });
    const epoch = lookup();
    const current = () =>
      !signal.aborted &&
      focusManager.isFocused() &&
      !!epoch &&
      epoch === lookup() &&
      client.getQueryData<{ id: string }>(key)?.id === owner;
    setError(null);
    setProgress({ count: 0, total: 0 });
    try {
      if (!onlineManager.isOnline()) throw new HistoryExportError('offline');
      const api = getScopedApi(current);
      if (!api) throw new HistoryExportError('changed');
      const file = await prepareWorkoutHistory({
        owner,
        api,
        format,
        signal,
        current,
        progress: (count, total) => setProgress({ count, total }),
      });
      if (current()) await saveExport(file, current);
    } catch (cause) {
      if (!current()) return;
      const code = cause instanceof HistoryExportError ? cause.code : null;
      if (code === 401) {
        await signOut();
        return;
      }
      switch (code) {
        case 403:
          setError('errorForbidden');
          break;
        case 429:
          setError('errorRateLimited');
          break;
        case 'offline':
          setError('exportOffline');
          break;
        case 'empty':
          setError('empty');
          break;
        default:
          setError('exportError');
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setProgress(null);
      }
    }
  }

  return { start, cancel, progress, error };
}
