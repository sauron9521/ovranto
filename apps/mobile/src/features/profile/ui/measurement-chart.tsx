import { useState } from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import { useMobileTheme } from '@/shared/config/theme-provider';
import { chartPoints, utcDay, type Trend } from '../lib/measurements';
import { Action, useJournalStyles, useJournalText } from './measurement-controls';

export function MeasurementChart({ trend, compact = false }: { trend: Trend; compact?: boolean }) {
  const styles = useJournalStyles();
  const { palette } = useMobileTheme();
  const { t, intl } = useJournalText();
  const [expanded, setExpanded] = useState(false);
  const points = chartPoints(trend);
  const delta = trend.changes[trend.range]?.delta;
  const period = t(trend.range);
  const format = (n: number, unit: string = trend.unit) =>
    intl.formatNumber(n, { maximumFractionDigits: 2 }) + ' ' + t(unit);
  const day = (time: string | number) =>
    intl.formatDate(time, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  const start = (utcDay(trend.asOf) - parseInt(trend.range, 10) + 1) * 86400000;
  const values = points.map((point) => point.value);
  return (
    <View style={styles.stack}>
      <Text accessibilityRole="header" style={styles.heading}>
        {t('chart', { metric: t(trend.metric), period })}
      </Text>
      <Text style={styles.text}>
        {t('latest')} ·{' '}
        {trend.latest ? format(trend.latest.value) + ' · ' + day(trend.latest.measuredAt) : '—'}
      </Text>
      <Text style={styles.text}>
        {t('change', { period })} ·{' '}
        {delta == null
          ? '—'
          : (delta > 0 ? '+' : '') + format(delta, trend.unit === '%' ? 'points' : trend.unit)}
      </Text>
      {points.length === 0 ? (
        <Text style={styles.muted}>{t('noPoints')}</Text>
      ) : (
        <>
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={t('chart', { metric: t(trend.metric), period })}
          >
            <Text style={styles.muted}>{format(Math.max(...values))}</Text>
            <Svg
              width="100%"
              height={compact ? 80 : 126}
              viewBox="0 0 320 120"
              preserveAspectRatio="none"
            >
              {[10, 60, 110].map((y) => (
                <Line key={y} x1={8} y1={y} x2={312} y2={y} stroke={palette.border} />
              ))}
              {points.length > 1 && (
                <Polyline
                  points={points.map((point) => point.x + ',' + point.y).join(' ')}
                  fill="none"
                  stroke={palette.primary}
                  strokeWidth={2}
                />
              )}
              {points.map((point) => (
                <Circle
                  key={point.measuredAt}
                  cx={point.x}
                  cy={point.y}
                  r={points.length > 40 ? 1.5 : 3}
                  fill={palette.primary}
                />
              ))}
            </Svg>
            <Text style={styles.muted}>{format(Math.min(...values))}</Text>
          </View>
          <Text style={styles.muted}>
            {day(start)} – {day(trend.asOf)} UTC
          </Text>
          {!compact && <Text style={styles.muted}>{t('chartHint')}</Text>}
          <Action label={t(expanded ? 'hide' : 'values')} onPress={() => setExpanded(!expanded)} />
          {expanded &&
            points.map((point) => (
              <Text key={point.measuredAt} style={styles.text}>
                {day(point.measuredAt)} · {format(point.value)}
              </Text>
            ))}
        </>
      )}
    </View>
  );
}
