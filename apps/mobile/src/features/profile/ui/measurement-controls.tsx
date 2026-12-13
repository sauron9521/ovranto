import { useIntl } from 'react-intl';
import { Pressable, Text, StyleSheet } from 'react-native';
import { createThemedStyles } from '@/shared/config/theme-provider';

export function useJournalText() {
  const intl = useIntl();
  const t = (key: string, values?: Record<string, string | number>) =>
    intl.formatMessage({ id: 'mobile.measurements.' + key }, values);
  return { t, intl };
}

export function Action({
  label,
  onPress,
  primary,
  disabled,
  selected,
  danger,
  testID,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  selected?: boolean;
  danger?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const styles = useJournalStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID}
      accessibilityState={{ disabled: !!disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        (primary || selected) && styles.primary,
        danger && styles.danger,
        (pressed || disabled) && styles.dim,
      ]}
    >
      <Text
        style={[styles.label, (primary || selected) && styles.onPrimary, danger && styles.onDanger]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export const useJournalStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: palette.background },
    content: { padding: 16, paddingBottom: 64, gap: 16 },
    card: {
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 16,
      padding: 16,
      backgroundColor: palette.surface,
      gap: 12,
    },
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
    stack: { gap: 6 },
    heading: { fontSize: 20, fontWeight: '700', color: palette.text },
    text: { fontSize: 16, color: palette.text },
    muted: { fontSize: 14, color: palette.muted },
    error: { fontSize: 15, color: palette.error },
    field: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.border,
      color: palette.text,
      padding: 12,
      minHeight: 48,
      fontSize: 16,
    },
    button: {
      minHeight: 46,
      minWidth: 46,
      paddingHorizontal: 12,
      paddingVertical: 10,
      justifyContent: 'center',
      alignItems: 'center',
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.border,
      maxWidth: '100%',
    },
    label: { color: palette.text, fontSize: 15, fontWeight: '600', textAlign: 'center' },
    primary: { backgroundColor: palette.primary, borderColor: palette.primary },
    onPrimary: { color: palette.primaryForeground },
    danger: { backgroundColor: palette.error, borderColor: palette.error },
    onDanger: { color: palette.errorForeground },
    dim: { opacity: 0.58 },
  }),
);
