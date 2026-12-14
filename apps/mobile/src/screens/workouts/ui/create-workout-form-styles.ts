import { StyleSheet } from 'react-native';
import { createThemedStyles } from '@/shared/config/theme-provider';

export const useWorkoutFormStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    label: { fontSize: 14, fontWeight: '600', color: palette.text },
    text: { color: palette.text, fontWeight: '600' },
    error: { color: palette.error, fontSize: 14 },
    input: {
      minHeight: 48,
      borderRadius: 12,
      backgroundColor: palette.surface,
      borderColor: palette.border,
      borderWidth: 1,
      paddingHorizontal: 14,
      color: palette.text,
    },
    metric: { flexBasis: '46%', flexGrow: 1, minWidth: 108, gap: 5 },
    actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
    action: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 8,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.border,
    },
    arrow: { color: palette.text, fontSize: 19, fontWeight: '600' },
    disabled: { opacity: 0.4 },
    disclosure: { minHeight: 44, justifyContent: 'center' },
    hint: { color: palette.muted, fontSize: 13, lineHeight: 18 },
    group: { gap: 12, padding: 14, borderColor: palette.border, borderWidth: 1, borderRadius: 12 },
    set: { gap: 8, padding: 12, borderRadius: 10, backgroundColor: palette.surface },
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
    },
    secondary: {
      padding: 14,
      borderRadius: 12,
      borderColor: palette.border,
      borderWidth: 1,
      minHeight: 44,
    },
  }),
);
