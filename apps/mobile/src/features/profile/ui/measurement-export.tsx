import { useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { JournalError, type journalApi } from '../model/measurement-api';
import type { ExportFormat } from '@ovranto/api-client/history-export';
import { prepareMeasurements } from '../model/measurement-export';
import { saveExport } from '@/shared/lib/save-export';
import { Action, useJournalStyles, useJournalText } from './measurement-controls';

export function MeasurementExport({
  api,
  onDenied,
}: {
  api: ReturnType<typeof journalApi>;
  onDenied: (error: JournalError) => void;
}) {
  const { t } = useJournalText();
  const styles = useJournalStyles();
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<{ count: number; total: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [api],
  );

  function cancel() {
    active.current?.abort();
    active.current = null;
    setProgress(null);
  }

  async function start(format: ExportFormat) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setFailure(null);
    setProgress({ count: 0, total: 0 });
    try {
      const file = await prepareMeasurements(api, format, signal, (count, total) =>
        setProgress({ count, total }),
      );
      await saveExport(file, () => !signal.aborted && api.current());
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof JournalError) {
        if (error.code === 401 || error.code === 403 || error.code === 'changed') {
          onDenied(error);
          return;
        }
        if (error.code === 'offline' || error.code === 429) {
          setFailure(error.code === 429 ? 'rate' : 'offline');
          return;
        }
      }
      setFailure('exportError');
    } finally {
      if (!signal.aborted) {
        active.current = null;
        setProgress(null);
      }
    }
  }

  return (
    <View style={styles.stack}>
      <Text style={styles.muted}>{t('exportHint')}</Text>
      <View style={styles.row}>
        {(['csv', 'json'] as const).map((format) => (
          <Action
            key={format}
            testID={'export-' + format}
            label={t('exportFile', { format: format.toUpperCase() })}
            disabled={!!progress}
            onPress={() => void start(format)}
          />
        ))}
        {progress && <Action label={t('cancel')} onPress={cancel} />}
      </View>
      {progress && (
        <Text accessibilityLiveRegion="polite" style={styles.text}>
          {progress.total ? t('exportProgress', progress) : t('loading')}
        </Text>
      )}
      {failure && (
        <Text accessibilityRole="alert" style={styles.error}>
          {t(failure)}
        </Text>
      )}
    </View>
  );
}
