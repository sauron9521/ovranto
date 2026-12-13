import { useQuery } from '@tanstack/react-query';
import { Text, View } from 'react-native';
import { limits } from '../lib/measurements';
import { JournalError, type JournalSession } from '../model/measurement-api';
import { summaryKey, useJournalApi } from '../model/use-journal-api';
import { Action, useJournalStyles, useJournalText } from './measurement-controls';
import { MeasurementChart } from './measurement-chart';

export function MeasurementSummary({ open, ...session }: JournalSession & { open: () => void }) {
  const api = useJournalApi(session);
  const { t, intl } = useJournalText();
  const styles = useJournalStyles();
  const query = useQuery({
    queryKey: summaryKey(session.owner),
    queryFn: ({ signal }) => api.summary(signal),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const code = query.error instanceof JournalError ? query.error.code : null;
  if (code === 401 || code === 403 || code === 'changed') return null;
  const data = query.data;
  return (
    <View testID="home-measurements" style={styles.card}>
      <Text style={styles.heading} accessibilityRole="header">
        {t('title')}
      </Text>
      {query.isPaused ? (
        <Text style={styles.muted}>{t('offline')}</Text>
      ) : query.isPending || query.isFetching ? (
        <Text style={styles.muted}>{t('loading')}</Text>
      ) : query.isError || !data ? (
        <>
          <Text style={styles.error} accessibilityRole="alert">
            {t(code === 429 ? 'rate' : 'loadError')}
          </Text>
          <Action label={t('retrySummary')} onPress={() => void query.refetch()} />
        </>
      ) : (
        <>
          {data.weight.latest ? (
            <MeasurementChart trend={data.weight} compact />
          ) : (
            <Text style={styles.muted}>{t(data.readings.length ? 'noWeight' : 'empty')}</Text>
          )}
          {data.readings.length > 0 && <Text style={styles.label}>{t('recent')}</Text>}
          {data.readings.map((row) => (
            <View key={row.id} style={styles.stack}>
              <Text style={styles.muted}>
                {intl.formatDate(row.measuredAt, {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </Text>
              <Text style={styles.text}>
                {row.values
                  .map(
                    ({ metric, value }) =>
                      t(metric) +
                      ' ' +
                      intl.formatNumber(value, { maximumFractionDigits: 2 }) +
                      ' ' +
                      t(limits[metric][2]),
                  )
                  .join(' · ')}
              </Text>
            </View>
          ))}
        </>
      )}
      <Action testID="home-measurement-journal" label={t('openJournal')} onPress={open} />
    </View>
  );
}
