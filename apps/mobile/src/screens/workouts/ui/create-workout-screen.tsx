import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { repeatWorkoutPlan } from '../model/repeat-workout';
import { useIntl } from 'react-intl';
import { Controller, FormProvider } from 'react-hook-form';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { createThemedStyles, useMobileTheme } from '@/shared/config/theme-provider';
import { useCreateWorkoutForm } from '../model/use-create-workout-form';
import { useWorkoutFormStyles } from './create-workout-form-styles';
import type { OfflineDraftLifecycle } from '@/features/workouts/draft-lifecycle';
import { WorkoutDraftPanel } from './workout-draft-panel';
import { WorkoutExerciseFields } from './workout-exercise-fields';

type FormProps = {
  lifecycle?: OfflineDraftLifecycle;
  repeat?: NonNullable<ReturnType<typeof repeatWorkoutPlan>>;
};

export function RepeatWorkoutScreen({
  ownerId,
  sourceId,
  lifecycle,
}: {
  ownerId: string;
  sourceId: string;
  lifecycle?: OfflineDraftLifecycle;
}) {
  const client = useQueryClient();
  const intl = useIntl();
  const styles = useWorkoutFormStyles();
  // The route is keyed by account and source. Refetches must never reset user edits.
  const [plan] = useState(() => repeatWorkoutPlan(client, ownerId, sourceId));
  if (!plan)
    return (
      <Text accessibilityRole="alert" style={styles.error}>
        {intl.formatMessage({ id: 'mobile.planning.repeatMissing' })}
      </Text>
    );
  return <CreateWorkoutScreen lifecycle={lifecycle} repeat={plan} />;
}

export function CreateWorkoutScreen({ lifecycle, repeat }: FormProps = {}) {
  const router = useRouter();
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
  } = useCreateWorkoutForm(lifecycle, repeat?.form);

  const submitDisabled =
    disabled || draft.blocksSubmission() || !draft.online || createWorkout.limited;
  const failure = createWorkout.failure;

  // Existing drafts (including uncertain writes) must be handled on their own.
  if (
    repeat &&
    !draft.bound &&
    draft.scope.status === 'ready' &&
    (draft.presence === 'exists' ||
      draft.presence === 'submission-pending' ||
      draft.presence === 'error')
  ) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <Text style={styles.text}>{t('repeatDraft')}</Text>
        <Pressable
          accessibilityRole="button"
          style={styles.button}
          onPress={() => router.replace('/workouts/new')}
        >
          <Text style={styles.buttonText}>{t('manageDraft')}</Text>
        </Pressable>
      </ScrollView>
    );
  }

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
        {!draft.hideForm && !(repeat && draft.presence === 'acknowledged') ? (
          <>
            {repeat && !draft.bound && draft.feedback === null && (
              <Text style={styles.hint}>{t('repeatHint')}</Text>
            )}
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
                exerciseNames={repeat?.exerciseNames}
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

            {!draft.online && !draft.bound && !draft.readOnly && (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                {t('offline')}
              </Text>
            )}
            {failure && failure.code !== 'offline' && (
              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
                {intl.formatMessage(
                  { id: 'mobile.planning.failure.' + failure.code },
                  { seconds: failure.seconds },
                )}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              testID="create-workout-submit"
              accessibilityState={{ disabled: submitDisabled, busy: createWorkout.isPending }}
              disabled={submitDisabled}
              onPress={submit}
              style={[styles.button, submitDisabled && styles.disabled]}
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
    disabled: { opacity: 0.6 },
    buttonText: { color: palette.primaryForeground, textAlign: 'center', fontWeight: '700' },
  }),
);
