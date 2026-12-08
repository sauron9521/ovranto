import { useCallback, useMemo } from 'react';
import { useFocusEffect } from 'expo-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  useAvailable,
  useScope,
  useApplyTemplate,
  templateReadOptions,
} from './received-template-query';
import {
  cloneOwnTemplate,
  readOwnLibrary,
  readOwnTemplate,
  writeOwnFolder,
  type FolderIntent,
  type FolderResult,
} from './own-template-api';
import { uuid } from '../lib/received-template';
import type { LibraryQuery } from '../lib/own-template';

export function useOwnLibrary(filters: LibraryQuery) {
  const available = useAvailable(),
    scope = useScope(),
    client = useQueryClient(),
    owner = scope?.ownerId ?? 'signed-out';
  const key = useMemo(
    () => ['account', owner, 'own-templates', filters] as const,
    [owner, filters],
  );
  const query = useQuery({
    ...templateReadOptions,
    queryKey: key,
    enabled: !!scope,
    queryFn: ({ signal }) => readOwnLibrary(scope!, filters, signal),
  });
  useFocusEffect(
    useCallback(() => {
      if (scope?.isCurrent())
        void client.invalidateQueries({ queryKey: key, exact: true }, { cancelRefetch: false });
    }, [scope, client, key]),
  );
  const mutation = useMutation({
    mutationFn: async (intent: FolderIntent): Promise<FolderResult> =>
      scope ? writeOwnFolder(scope, intent) : { kind: 'session_changed' },
    retry: false,
    networkMode: 'always',
  });
  return { query, scope, available, mutation };
}
export function useOwnTemplate(id: string) {
  const available = useAvailable(),
    scope = useScope(),
    client = useQueryClient(),
    owner = scope?.ownerId ?? 'signed-out';
  const key = useMemo(() => ['account', owner, 'own-template', id] as const, [owner, id]);
  const query = useQuery({
    ...templateReadOptions,
    queryKey: key,
    enabled: !!scope && uuid.safeParse(id).success,
    queryFn: ({ signal }) => readOwnTemplate(scope!, id, signal),
  });
  useFocusEffect(
    useCallback(() => {
      if (scope?.isCurrent())
        void client.invalidateQueries({ queryKey: key, exact: true }, { cancelRefetch: false });
    }, [scope, client, key]),
  );
  const mutation = useApplyTemplate(scope, id, 'own');
  const cloneMutation = useMutation({
    mutationFn: async ({
      revision,
      title,
    }: {
      revision: string;
      title: string;
    }): ReturnType<typeof cloneOwnTemplate> => {
      if (!scope?.isCurrent()) return { kind: 'session_changed' };
      if (!available) return { kind: 'offline' };
      if (
        !query.isSuccess ||
        query.isFetching ||
        query.isPaused ||
        query.data.revision !== revision
      )
        return { kind: 'conflict' };
      return cloneOwnTemplate(scope, query.data, title);
    },
    retry: false,
    networkMode: 'always',
    onSuccess: (result) => {
      if (result.kind === 'saved' && scope?.isCurrent()) {
        void client.invalidateQueries({ queryKey: ['account', owner, 'own-templates'] });
      }
    },
  });
  return { query, scope, available, mutation, cloneMutation };
}
