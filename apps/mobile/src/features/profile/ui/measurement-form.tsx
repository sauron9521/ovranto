import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Text, TextInput, View } from 'react-native';
import {
  limits,
  metrics,
  measurementDefaults,
  measurementSchema,
  measurementChanges,
  type Measurement,
} from '../lib/measurements';
import type { Change } from '../model/measurement-api';
import { Action, useJournalStyles, useJournalText } from './measurement-controls';

export function MeasurementForm({
  entry,
  save,
  cancel,
  busy,
  uncertain,
}: {
  entry?: Measurement;
  save: (action: Change) => Promise<void>;
  cancel: () => void;
  busy: boolean;
  uncertain: boolean;
}) {
  const styles = useJournalStyles();
  const { t } = useJournalText();
  const {
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    defaultValues: measurementDefaults(entry),
    resolver: zodResolver(
      measurementSchema({
        required: t('required'),
        date: t('badDate'),
        notes: t('badNotes'),
        invalid: (min, max) => t('invalid', { min, max }),
      }),
    ),
  });
  const submit = handleSubmit(async (values) => {
    const body = measurementChanges(values, entry);
    if (!Object.keys(body).length) {
      setError('root', { message: t('unchanged') });
      return;
    }
    await save(entry ? { kind: 'edit', id: entry.id, body } : { kind: 'create', body });
  });
  const disabled = busy || isSubmitting;
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.heading}>
        {t(entry ? 'edit' : 'add')}
      </Text>
      <Text style={styles.muted}>{t('hint')}</Text>
      {([...metrics, 'measuredAt', 'notes'] as const).map((name) => {
        const numeric = name !== 'measuredAt' && name !== 'notes';
        const label = numeric
          ? t(name) + ' (' + t(limits[name][2]) + ')'
          : t(name === 'notes' ? 'notes' : 'date');
        return (
          <Controller
            key={name}
            name={name}
            control={control}
            render={({ field, fieldState }) => (
              <View style={styles.stack}>
                <Text style={styles.text}>{label}</Text>
                <TextInput
                  ref={field.ref}
                  value={field.value}
                  accessibilityLabel={label}
                  testID={'measurement-' + name}
                  style={styles.field}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  keyboardType={numeric ? 'decimal-pad' : 'default'}
                  autoCorrect={false}
                  multiline={name === 'notes'}
                  autoCapitalize="none"
                  editable={!disabled && !uncertain}
                />
                {fieldState.error && (
                  <Text accessibilityRole="alert" style={styles.error}>
                    {fieldState.error.message}
                  </Text>
                )}
              </View>
            )}
          />
        );
      })}
      {errors.root?.message && (
        <Text accessibilityRole="alert" style={styles.error}>
          {errors.root.message}
        </Text>
      )}
      {!uncertain && (
        <Action
          primary
          disabled={disabled}
          label={t(disabled ? 'saving' : 'save')}
          testID="measurement-save"
          onPress={() => void submit()}
        />
      )}
      <Action disabled={disabled} label={t(uncertain ? 'check' : 'cancel')} onPress={cancel} />
    </View>
  );
}
