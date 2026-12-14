import { useIntl } from 'react-intl';
import { Controller, FormProvider } from 'react-hook-form';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { createThemedStyles, useMobileTheme } from '@/shared/config/theme-provider';
import { useCreateWorkoutForm } from '../model/use-create-workout-form';
import { useWorkoutFormStyles } from './create-workout-form-styles';
import type { OfflineDraftLifecycle } from '@/features/workouts/draft-lifecycle';
import { WorkoutDraftPanel } from './workout-draft-panel';
import { WorkoutExerciseFields } from './workout-exercise-fields';

export function CreateWorkoutScreen({ lifecycle }: { lifecycle?: OfflineDraftLifecycle } = {}) {
  const intl = useIntl();
  const t = (key: string) => intl.formatMessage({ id: 'mobile.planning.' + key });
  const styles = { ...useStyles(), ...useWorkoutFormStyles() };
  const { palette } = useMobileTheme();
  const {
    form,
    control,
    errors,
    fields,
    append,
    remove,
    move,
    disabled,
    createWorkout,
    submit,
    draft,
    submissionStarted,
  } = useCreateWorkoutForm(lifecycle);

  return (
    <FormProvider {...form}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        alwaysBounceVertical={false}
        testID="create-workout-scroll"
      >
        <Text style={styles.heading}>
          {intl.formatMessage({ id: 'mobile.navigation.newWorkout' })}
        </Text>
        <WorkoutDraftPanel
          draft={draft}
          disabled={disabled}
          submissionStarted={submissionStarted}
        />
        {!draft.hideForm ? (
          <>
            <Text style={styles.label}>{t('title')}</Text>
            <Controller
              control={control}
              name="title"
              render={({ field }) => (
                <TextInput
                  testID="workout-draft-title-input"
                  accessibilityLabel={t('titleLabel')}
                  placeholder={t('titleHint')}
                  placeholderTextColor={palette.muted}
                  style={styles.input}
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  editable={!disabled && !draft.readOnly}
                />
              )}
            />
            {errors.title?.message ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {t('invalidTitle')}
              </Text>
            ) : null}

            {fields.map((field, index) => (
              <WorkoutExerciseFields
                key={field.id}
                index={index}
                disabled={disabled || draft.readOnly}
                exerciseCount={fields.length}
                onMove={(destination) => move(index, destination)}
                onRemove={() => remove(index)}
              />
            ))}
            {errors.exercises?.root?.message ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {errors.exercises.root.message}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('addExercise')}
              accessibilityState={{ disabled: disabled || draft.readOnly || fields.length >= 50 }}
              testID="workout-exercise-add"
              disabled={disabled || draft.readOnly || fields.length >= 50}
              onPress={() => append({ exerciseId: '', sets: [{ reps: '10', weightKg: '' }] })}
              style={styles.secondary}
            >
              <Text style={styles.text}>+ {t('addExercise')}</Text>
            </Pressable>

            {createWorkout.isError ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {createWorkout.error.message}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              testID="create-workout-submit"
              accessibilityState={{ disabled: disabled || draft.blocksSubmission() }}
              disabled={disabled || draft.blocksSubmission()}
              onPress={submit}
              style={styles.button}
            >
              <Text style={styles.buttonText}>
                {t(createWorkout.isPending ? 'creating' : 'create')}
              </Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    </FormProvider>
  );
}

const useStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    content: { gap: 12, paddingHorizontal: 20, paddingTop: 24, paddingBottom: 64 },
    heading: { fontSize: 25, fontWeight: '700', color: palette.text },
    button: {
      backgroundColor: palette.primary,
      padding: 16,
      borderRadius: 12,
      marginTop: 8,
      minHeight: 48,
    },
    buttonText: { color: palette.primaryForeground, textAlign: 'center', fontWeight: '700' },
  }),
);
