import { useIntl } from 'react-intl';
import { StyleSheet, Text, View } from 'react-native';
import type { WorkoutDetails } from '@/features/workouts/details';
import { createThemedStyles } from '@/shared/config/theme-provider';
import { workoutTotals } from '../model/workout-comparison';

type Props = {
  exercises: WorkoutDetails['exercises'];
  completed: number;
  skipped: number;
};

export function WorkoutComparison({ exercises, completed, skipped }: Props) {
  const intl = useIntl();
  const styles = useStyles();
  const totals = workoutTotals(exercises);
  const label = (key: string) => intl.formatMessage({ id: 'mobile.comparison.' + key });
  return (
    <View style={styles.card} testID="workout-comparison">
      <Text accessibilityRole="header" style={styles.title}>
        {label('title')}
      </Text>
      <Text style={styles.caption}>
        {intl.formatMessage({ id: 'mobile.comparison.counts' }, { completed, skipped })}
      </Text>
      {totals.map(({ metric, count, plan, result, delta }) => {
        const name = intl.formatMessage({ id: 'mobile.set.' + metric });
        const values = {
          name,
          count,
          completed,
          plan: intl.formatNumber(plan, { maximumFractionDigits: 2 }),
          result: intl.formatNumber(result, { maximumFractionDigits: 2 }),
          delta: intl.formatNumber(delta, { maximumFractionDigits: 2, signDisplay: 'exceptZero' }),
        };
        return (
          <View
            key={metric}
            accessible
            accessibilityLabel={intl.formatMessage({ id: 'mobile.comparison.row' }, values)}
            style={styles.row}
          >
            <Text style={styles.caption}>
              {name} · {count}/{completed}
            </Text>
            <Text style={styles.values}>
              {values.plan} → {values.result} ({values.delta})
            </Text>
          </View>
        );
      })}
      <Text style={styles.caption}>{label(totals.length ? 'coverage' : 'noTotals')}</Text>
    </View>
  );
}

const useStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    card: {
      gap: 10,
      backgroundColor: palette.surface,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 14,
      padding: 14,
    },
    title: { fontSize: 18, fontWeight: '600', color: palette.text },
    caption: { fontSize: 13, lineHeight: 18, color: palette.muted },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      borderTopWidth: 1,
      borderColor: palette.border,
      paddingTop: 9,
      gap: 6,
    },
    values: {
      fontSize: 15,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
      color: palette.text,
      flexShrink: 1,
    },
  }),
);
