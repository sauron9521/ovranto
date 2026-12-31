import { useCallback, useMemo } from 'react';
import { useFocusEffect } from 'expo-router';
import { useQuery, useMutation, useQueryClient, onlineManager } from '@tanstack/react-query';
import {
  useAvailable,
  useScope,
  useApplyTemplate,
  templateReadOptions,
  readyTemplateData,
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
import type { LibraryQuery, OwnSnapshot } from '../lib/own-template';
import { retainPrivateReadDenial } from '@/shared/api/api-error-policy';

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
    queryFn: ({ signal }) =>
      retainPrivateReadDenial(client.getQueryState(key)?.error, () =>
        readOwnLibrary(scope!, filters, signal),
      ),
  });
  useFocusEffect(
    useCallback(() => {
      if (scope?.isCurrent())
        void client.invalidateQueries({ queryKey: key, exact: true }, { cancelRefetch: false });
    }, [scope, client, key]),
  );
  const mutation = useMutation({
    mutationFn: async (intent: FolderIntent): Promise<FolderResult> => {
      if (!scope?.isCurrent()) return { kind: 'session_changed' };
      if (!onlineManager.isOnline()) return { kind: 'offline' };
      const live = readyTemplateData(client, key);
      if (!live || live !== query.data) return { kind: 'conflict' };
      return writeOwnFolder(scope, intent);
    },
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
    queryFn: ({ signal }) =>
      retainPrivateReadDenial(client.getQueryState(key)?.error, () =>
        readOwnTemplate(scope!, id, signal),
      ),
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
      if (!onlineManager.isOnline()) return { kind: 'offline' };
      const live = readyTemplateData<OwnSnapshot>(client, key);
      if (!live || live.revision !== revision) return { kind: 'conflict' };
      return cloneOwnTemplate(scope, live, title);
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
