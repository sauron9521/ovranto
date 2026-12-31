import { type ComponentRef, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { limits, metrics, type Measurement, type Metric, type Range } from '../lib/measurements';
import { JournalError, type Change, type JournalSession } from '../model/measurement-api';
import { useJournalApi, journalKey } from '../model/use-journal-api';
import { Action, useJournalStyles, useJournalText } from './measurement-controls';
import { MeasurementChart } from './measurement-chart';
import { MeasurementExport } from './measurement-export';
import { MeasurementForm } from './measurement-form';

type Editor = { kind: 'create' } | { kind: 'edit' | 'delete'; entry: Measurement };
const ranges: Range[] = ['7d', '30d', '90d'];

function failure(error: unknown, write = false) {
  if (error instanceof JournalError) {
    if (error.code === 'offline') return 'offline';
    if (error.code === 429) return 'rate';
    if (error.code === 400) return 'invalidRequest';
    if (error.code === 404) return 'missing';
  }
  return write ? 'writeError' : 'loadError';
}

export function MeasurementJournal({ owner, getScopedApi, signOut }: JournalSession) {
  const { t, intl } = useJournalText();
  const styles = useJournalStyles();
  const client = useQueryClient();
  const locked = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [metric, setMetric] = useState<Metric>('weightKg');
  const [range, setRange] = useState<Range>('30d');
  const [page, setPage] = useState(1);
  const api = useJournalApi({ owner, getScopedApi, signOut });
  const key = journalKey(owner);
  const options = { retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: true };
  const history = useQuery({
    ...options,
    queryKey: [...key, 'history', page],
    queryFn: ({ signal }) => api.history(page, signal),
  });
  const trend = useQuery({
    ...options,
    queryKey: [...key, 'trend', metric, range],
    queryFn: ({ signal }) => api.trend(metric, range, signal),
  });
  const mutation = useMutation({
    mutationFn: api.write,
    retry: false,
    networkMode: 'always',
    gcTime: 0,
  });
  const [exportDenied, setExportDenied] = useState<JournalError | null>(null);
  const blocked = [history.error, trend.error, mutation.error, exportDenied].find(
    (e) => e instanceof JournalError && (e.code === 401 || e.code === 403 || e.code === 'changed'),
  );

  function open(next: Editor | null) {
    mutation.reset();
    setEditor(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  async function save(change: Change) {
    if (locked.current || !api.current()) return;
    locked.current = true;
    try {
      await mutation.mutateAsync(change);
      if (!api.current()) return;
      if (change.kind === 'create') setPage(1);
      if (change.kind === 'delete' && history.data?.data.length === 1 && page > 1)
        setPage(page - 1);
      setEditor(null);
      scroll.current?.scrollTo({ y: 0, animated: false });
    } catch {
      // The server may have committed even if the client lost its response.
      // Reconcile with GETs only. An uncertain write needs an explicit history review.
    } finally {
      locked.current = false;
      if (api.current()) void client.invalidateQueries({ queryKey: key });
    }
  }

  if (blocked instanceof JournalError)
    return blocked.code === 401 ? null : (
      <View style={styles.content}>
        <Text style={styles.error} accessibilityRole="alert">
          {t(blocked.code === 'changed' ? 'changed' : 'denied')}
        </Text>
      </View>
    );
  const date = (entry: Measurement) =>
    intl.formatDate(new Date(entry.measuredAt), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  const error = mutation.isError ? failure(mutation.error, true) : null;
  const busy = mutation.isPending;
  const uncertain = error === 'writeError';
  const stalePage = !!history.data && page > Math.max(1, history.data.meta.totalPages);
  const retry = (error: unknown, refetch: () => unknown) => (
    <View style={styles.stack}>
      <Text accessibilityRole="alert" style={styles.error}>
        {t(failure(error))}
      </Text>
      <Action label={t('retry')} onPress={() => void refetch()} />
    </View>
  );

  return (
    <ScrollView
      ref={scroll}
      testID="measurement-scroll"
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      alwaysBounceVertical={false}
    >
      {editor ? (
        <>
          {editor.kind === 'delete' ? (
            <View style={styles.card}>
              <Text style={styles.heading}>{t('confirm', { date: date(editor.entry) })}</Text>
              {!uncertain && (
                <Action
                  danger
                  disabled={busy}
                  testID="measurement-confirm"
                  label={t('remove')}
                  onPress={() => void save({ kind: 'delete', id: editor.entry.id })}
                />
              )}
              <Action
                disabled={busy}
                label={t(uncertain ? 'check' : 'cancel')}
                onPress={() => open(null)}
              />
            </View>
          ) : (
            <MeasurementForm
              entry={editor.kind === 'edit' ? editor.entry : undefined}
              busy={busy}
              uncertain={uncertain}
              save={save}
              cancel={() => open(null)}
            />
          )}
          {error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {t(error)}
            </Text>
          )}
        </>
      ) : (
        <>
          {mutation.isSuccess && (
            <Text accessibilityLiveRegion="polite" style={styles.text}>
              {t(mutation.variables.kind === 'delete' ? 'removed' : 'saved')}
            </Text>
          )}
          <View style={styles.row}>
            <Action
              primary
              label={t('add')}
              testID="measurement-add"
              onPress={() => open({ kind: 'create' })}
            />
            <Action
              label={t('refresh')}
              disabled={history.isFetching || trend.isFetching}
              onPress={() => void client.invalidateQueries({ queryKey: key })}
            />
          </View>
          <View style={styles.card}>
            <Text style={styles.heading} accessibilityRole="header">
              {t('trend')}
            </Text>
            <View style={styles.row}>
              {metrics.map((item) => (
                <Action
                  key={item}
                  label={t(item)}
                  selected={metric === item}
                  onPress={() => setMetric(item)}
                />
              ))}
            </View>
            <View style={styles.row}>
              {ranges.map((item) => (
                <Action
                  key={item}
                  label={t(item)}
                  selected={range === item}
                  onPress={() => setRange(item)}
                />
              ))}
            </View>
            {trend.isPaused ? (
              <Text style={styles.muted}>{t('offline')}</Text>
            ) : trend.isPending || trend.isFetching ? (
              <Text style={styles.muted}>{t('loading')}</Text>
            ) : trend.isError ? (
              retry(trend.error, trend.refetch)
            ) : (
              <MeasurementChart key={metric + range} trend={trend.data} />
            )}
          </View>
          <Text style={styles.heading} accessibilityRole="header">
            {t('history')}
          </Text>
          {!history.isError && !!history.data?.meta.total && (
            <MeasurementExport api={api} onDenied={setExportDenied} />
          )}
          {history.isPaused ? (
            <Text style={styles.muted}>{t('offline')}</Text>
          ) : history.isPending || history.isFetching ? (
            <Text style={styles.muted}>{t('loading')}</Text>
          ) : history.isError ? (
            retry(history.error, history.refetch)
          ) : (
            <>
              {!history.data.data.length && (
                <Text style={styles.text}>{t(stalePage ? 'pageEmpty' : 'empty')}</Text>
              )}
              {history.data.data.map((entry) => (
                <View key={entry.id} style={styles.card}>
                  <Text accessibilityRole="header" style={styles.heading}>
                    {date(entry)}
                  </Text>
                  {metrics.map(
                    (item) =>
                      entry[item] !== null && (
                        <Text key={item} style={styles.text}>
                          {t(item)} · {intl.formatNumber(entry[item], { maximumFractionDigits: 2 })}{' '}
                          {t(limits[item][2])}
                        </Text>
                      ),
                  )}
                  {entry.notes && <Text style={styles.muted}>{entry.notes}</Text>}
                  <View style={styles.row}>
                    {(['edit', 'delete'] as const).map((kind) => (
                      <Action
                        key={kind}
                        label={t(kind)}
                        accessibilityLabel={t(kind) + ' · ' + date(entry)}
                        onPress={() => open({ kind, entry })}
                      />
                    ))}
                  </View>
                </View>
              ))}
              {(history.data.meta.totalPages > 1 || page > 1) && (
                <View style={styles.row}>
                  <Action
                    label={t('previous')}
                    disabled={page <= 1}
                    onPress={() =>
                      setPage(Math.max(1, Math.min(page - 1, history.data.meta.totalPages)))
                    }
                  />
                  {!stalePage && (
                    <Text style={styles.text}>
                      {page} / {history.data.meta.totalPages}
                    </Text>
                  )}
                  <Action
                    label={t('next')}
                    disabled={page >= history.data.meta.totalPages}
                    onPress={() => setPage(page + 1)}
                  />
                </View>
              )}
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}
