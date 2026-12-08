import { useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { ActivityIndicator, ScrollView, Text, TextInput, View } from 'react-native';
import { useIntl } from 'react-intl';
import {
  useOwnLibrary,
  type LibraryQuery,
  type FolderIntent,
  type FolderResult,
} from '@/features/workouts';
import { TemplateAction as Action, useTemplateStyles } from './received-templates-screen';

const initial: LibraryQuery = {
  folderId: null,
  folderStatus: 'active',
  folderPage: 1,
  status: 'active',
  page: 1,
};
export function OwnTemplateLibraryScreen() {
  const styles = useTemplateStyles(),
    router = useRouter(),
    intl = useIntl();
  const t = (key: string) => intl.formatMessage({ id: 'web.ownTemplates.' + key });
  const common = (key: string) => intl.formatMessage({ id: 'web.receivedTemplates.' + key });
  const [filters, setFilters] = useState(initial);
  const [name, setName] = useState(''),
    [rename, setRename] = useState('');
  const [archive, setArchive] = useState<string | null>(null);
  const [result, setResult] = useState<FolderResult | null>(null);
  const { query, scope, available, mutation } = useOwnLibrary(filters);
  const lock = useRef(false);
  const lost =
    result &&
    ['unauthenticated', 'forbidden', 'not_found', 'session_changed'].includes(result.kind);
  const data =
    available &&
    scope?.isCurrent() &&
    query.isSuccess &&
    !query.isFetching &&
    !query.isPaused &&
    !lost
      ? query.data
      : undefined;
  const blocked = mutation.isPending || (!!result && result.kind !== 'invalid');
  if (data && !blocked) {
    const folderPage = Math.min(filters.folderPage, Math.max(1, data.folders.totalPages));
    const page = Math.min(filters.page, Math.max(1, data.templates.totalPages));
    if (folderPage !== filters.folderPage || page !== filters.page) {
      setFilters({ ...filters, folderPage, page });
    }
  }
  function change(next: Partial<LibraryQuery>) {
    if (blocked || lock.current) return;
    setArchive(null);
    setResult(null);
    setFilters((current) => ({ ...current, ...next }));
  }
  function write(intent: FolderIntent) {
    if (!data || !scope?.isCurrent() || blocked || lock.current) return;
    lock.current = true;
    setArchive(null);
    mutation.mutate(intent, {
      onSuccess: (outcome) => {
        if (scope.isCurrent()) setResult(outcome);
      },
      onError: () => {
        if (scope.isCurrent()) setResult({ kind: 'uncertain' });
      },
      onSettled: () => {
        lock.current = false;
      },
    });
  }
  function move(index: number, delta: -1 | 1) {
    if (
      !data ||
      filters.folderStatus !== 'active' ||
      data.folders.data.length !== data.folders.total
    )
      return;
    const expectedIds = data.folders.data.map((row) => row.id),
      folderIds = [...expectedIds],
      to = index + delta;
    if (to < 0 || to >= folderIds.length) return;
    [folderIds[index], folderIds[to]] = [folderIds[to]!, folderIds[index]!];
    write({ kind: 'reorder', expectedIds, folderIds });
  }
  async function reload() {
    if (lock.current || mutation.isPending || !scope?.isCurrent()) return;
    lock.current = true;
    try {
      const atInitialView =
        filters.folderId === null &&
        filters.folderStatus === 'active' &&
        filters.folderPage === 1 &&
        filters.status === 'active' &&
        filters.page === 1;
      // Switching the query key loads the root directly, even if the selected folder is gone.
      if (atInitialView) {
        const fresh = await query.refetch();
        if (!scope.isCurrent() || !fresh.isSuccess) return;
      }
      setResult(null);
      setArchive(null);
      setName('');
      setRename('');
      setFilters(initial);
    } finally {
      lock.current = false;
    }
  }
  const feedback = {
    saved: t('folderSaved'),
    invalid: t('folderInvalid'),
    conflict: t('folderConflict'),
    uncertain: t('folderUncertain'),
    unauthenticated: common('forbidden'),
    forbidden: common('forbidden'),
    not_found: common('unavailable'),
    rate_limited: common('rateLimited'),
    offline: common('unavailable'),
    session_changed: common('unavailable'),
  };
  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>{t('title')}</Text>
      <Text style={styles.muted}>{t('description')}</Text>
      {query.isFetching && !query.isPaused && <ActivityIndicator />}
      {(!available || !scope?.isCurrent() || query.isError || query.isPaused) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {common('unavailable')}
        </Text>
      )}
      {result && (
        <Text
          accessibilityRole={result.kind === 'saved' ? 'text' : 'alert'}
          style={result.kind === 'saved' ? styles.heading : styles.error}
        >
          {feedback[result.kind]}
        </Text>
      )}
      {data && (
        <>
          <Text style={styles.heading}>{t('folders')}</Text>
          <View style={styles.row}>
            {(['active', 'archived'] as const).map((status) => (
              <Action
                key={status}
                label={(filters.folderStatus === status ? '✓ ' : '') + t(status)}
                disabled={blocked || filters.folderStatus === status}
                onPress={() => change({ folderStatus: status, folderPage: 1 })}
              />
            ))}
          </View>
          <Action
            label={t('root')}
            disabled={blocked || filters.folderId === null}
            onPress={() => change({ folderId: null, page: 1, status: 'active' })}
          />
          {data.folders.data.length === 0 && <Text style={styles.muted}>{t('folderEmpty')}</Text>}
          {data.folders.data.map((folder, index) => (
            <View key={folder.id} style={styles.card}>
              <Action
                label={(filters.folderId === folder.id ? '✓ ' : '') + folder.name}
                disabled={blocked || filters.folderId === folder.id}
                onPress={() => {
                  setRename(folder.name);
                  change({
                    folderId: folder.id,
                    page: 1,
                    status: folder.archivedAt ? 'archived' : 'active',
                  });
                }}
              />
              {filters.folderStatus === 'active' && (
                <View style={styles.row}>
                  <Action
                    label={t('up') + ': ' + folder.name}
                    disabled={blocked || index === 0}
                    onPress={() => move(index, -1)}
                  />
                  <Action
                    label={t('down') + ': ' + folder.name}
                    disabled={blocked || index === data.folders.data.length - 1}
                    onPress={() => move(index, 1)}
                  />
                </View>
              )}
            </View>
          ))}
          <View style={styles.row}>
            {filters.folderPage > 1 && (
              <Action
                label={common('previous')}
                disabled={blocked}
                onPress={() => change({ folderPage: filters.folderPage - 1 })}
              />
            )}
            {filters.folderPage < data.folders.totalPages && (
              <Action
                label={common('next')}
                disabled={blocked}
                onPress={() => change({ folderPage: filters.folderPage + 1 })}
              />
            )}
          </View>
          {filters.folderStatus === 'active' && (
            <View style={styles.card}>
              <Text style={styles.muted}>{t('folderName')}</Text>
              <TextInput
                accessibilityLabel={t('folderName')}
                style={styles.input}
                value={name}
                editable={!blocked}
                maxLength={120}
                onChangeText={setName}
              />
              <Action
                testID="own-folder-create"
                label={t('createFolder')}
                disabled={blocked || name.trim().length < 2 || data.folders.total >= 100}
                onPress={() => write({ kind: 'create', name })}
              />
            </View>
          )}
          <Text style={styles.heading}>{data.folder?.name ?? t('root')}</Text>
          {data.folder && !data.folder.archivedAt && (
            <View style={styles.card}>
              <TextInput
                accessibilityLabel={t('renameFolder')}
                style={styles.input}
                value={rename}
                editable={!blocked}
                maxLength={120}
                onChangeText={setRename}
              />
              <Action
                label={t('renameFolder')}
                disabled={blocked || rename.trim().length < 2 || rename.trim() === data.folder.name}
                onPress={() => write({ kind: 'rename', id: data.folder!.id, name: rename })}
              />
              <Action
                label={t('archiveFolder')}
                disabled={blocked}
                onPress={() => setArchive(data.folder!.id)}
              />
              {archive === data.folder.id && (
                <>
                  <Text style={styles.muted}>{t('archiveConfirm')}</Text>
                  <Action
                    testID="own-folder-archive-confirm"
                    label={t('archiveFolder')}
                    disabled={blocked}
                    onPress={() => write({ kind: 'archive', id: archive! })}
                  />
                  <Action
                    label={intl.formatMessage({ id: 'common.cancel' })}
                    onPress={() => setArchive(null)}
                  />
                </>
              )}
            </View>
          )}
          <View style={styles.row}>
            {(['active', 'archived'] as const).map((status) => (
              <Action
                key={status}
                label={(filters.status === status ? '✓ ' : '') + t(status)}
                disabled={blocked || filters.status === status}
                onPress={() => change({ status, page: 1 })}
              />
            ))}
          </View>
          {data.templates.data.length === 0 && <Text style={styles.muted}>{t('empty')}</Text>}
          {data.templates.data.map((row) => (
            <View key={row.id} style={styles.card}>
              <Text style={styles.heading}>{row.title}</Text>
              {row.notes && (
                <Text numberOfLines={3} style={styles.muted}>
                  {row.notes}
                </Text>
              )}
              <Action
                testID={'own-template-open-' + row.id}
                label={common('open')}
                disabled={blocked}
                onPress={() =>
                  router.push({
                    pathname: '/workouts/my-templates/[templateId]',
                    params: { templateId: row.id },
                  })
                }
              />
            </View>
          ))}
          <View style={styles.row}>
            {filters.page > 1 && (
              <Action
                label={common('previous')}
                disabled={blocked}
                onPress={() => change({ page: filters.page - 1 })}
              />
            )}
            {filters.page < data.templates.totalPages && (
              <Action
                label={common('next')}
                disabled={blocked}
                onPress={() => change({ page: filters.page + 1 })}
              />
            )}
          </View>
        </>
      )}
      {!lost && (
        <Action
          label={t('reload')}
          disabled={!available || mutation.isPending || (query.isFetching && !query.isPaused)}
          onPress={() => void reload()}
        />
      )}
    </ScrollView>
  );
}
