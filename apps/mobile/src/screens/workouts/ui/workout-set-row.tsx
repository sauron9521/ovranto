import { useState } from 'react';
import { useIntl, type IntlShape } from 'react-intl';
import type { PreviousSetHint } from '@/features/workouts/previous-sets';
import { Controller } from 'react-hook-form';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useWorkoutSetRow, type WorkoutSetRowOptions } from '@/features/workouts/set-row';
import { setDifferences } from '../model/workout-comparison';
import { createThemedStyles } from '@/shared/config/theme-provider';

function HistoricalSetHint({ hint, setId }: { hint: PreviousSetHint; setId: string }) {
  const intl = useIntl();
  const styles = useStyles();
  const { actualReps, actualWeightKg } = hint;
  const id =
    actualReps === null
      ? 'mobile.workout.previousSetWeight'
      : actualWeightKg === null
        ? 'mobile.workout.previousSetReps'
        : 'mobile.workout.previousSet';
  return (
    <Text testID={`set-previous-${setId}`} style={styles.caption}>
      {intl.formatMessage(
        { id },
        {
          weight:
            actualWeightKg === null
              ? ''
              : intl.formatNumber(actualWeightKg, { maximumFractionDigits: 2 }),
          reps: actualReps === null ? '' : intl.formatNumber(actualReps),
        },
      )}
    </Text>
  );
}

const fields = [
  ['actualReps', 'reps', 'number-pad'],
  ['actualWeightKg', 'weight', 'decimal-pad'],
  ['actualDurationSeconds', 'duration', 'number-pad'],
  ['actualDistanceMeters', 'distance', 'decimal-pad'],
  ['restSeconds', 'rest', 'number-pad'],
  ['rpe', 'rpe', 'decimal-pad'],
  ['rir', 'rir', 'number-pad'],
  ['notes', 'notes', 'default'],
] as const;

function metricValue(intl: IntlShape, key: string, amount: number, signed = false) {
  const value = intl.formatNumber(amount, {
    maximumFractionDigits: 2,
    signDisplay: signed ? 'exceptZero' : 'auto',
  });
  if (key === 'rpe' || key === 'rir') return key.toUpperCase() + ' ' + value;
  return intl.formatMessage({ id: 'mobile.set.' + key + 'Value' }, { value });
}

function SetSummary({ set, plan }: { set: WorkoutSetRowOptions['set']; plan: boolean }) {
  const intl = useIntl();
  const styles = useStyles();
  const metrics = [
    ['reps', plan ? set.plannedReps : set.actualReps],
    ['weight', plan ? set.plannedWeightKg : set.actualWeightKg],
    ['duration', plan ? set.plannedDurationSeconds : set.actualDurationSeconds],
    ['distance', plan ? set.plannedDistanceMeters : set.actualDistanceMeters],
    ['rpe', plan ? set.targetRpe : set.rpe],
    ['rir', plan ? set.targetRir : set.rir],
    ['rest', plan ? null : set.restSeconds],
  ] as const;
  const values = metrics.flatMap(([key, raw]) => {
    if (raw == null) return [];
    return [metricValue(intl, key, Number(raw))];
  });
  return (
    <>
      {values.length > 0 ? (
        <Text style={styles.caption}>
          {intl.formatMessage(
            { id: plan ? 'mobile.set.plan' : 'mobile.set.result' },
            { values: values.join(' · ') },
          )}
        </Text>
      ) : null}
      {!plan && set.notes ? (
        <Text selectable style={styles.caption}>
          {set.notes}
        </Text>
      ) : null}
    </>
  );
}

export function WorkoutSetRow(
  options: WorkoutSetRowOptions & { previousHint?: PreviousSetHint; showComparison?: boolean },
) {
  const styles = useStyles();
  const intl = useIntl();
  const t = (key: string, values?: Record<string, string | number>) =>
    intl.formatMessage({ id: 'mobile.set.' + key }, values);
  const [expanded, setExpanded] = useState(false);
  const { set, editable, reconciling = false } = options;
  const {
    visibleSet,
    isSaved,
    isEditing,
    submitting,
    limited,
    uncertainWriteUnverified,
    conflict,
    reviewRequired,
    canReview,
    reviewLatest,
    submitDisabled,
    writingBlocked,
    saving,
    savingDisabled,
    control,
    errors,
    saveCompleted,
    skipSet,
    beginEditing,
    cancelEditing,
    errorMessage,
  } = useWorkoutSetRow(options);
  const differences =
    options.showComparison && !editable && !reconciling
      ? setDifferences(visibleSet).map(({ metric, delta }) =>
          metricValue(intl, metric, delta, true),
        )
      : [];
  const hasEndurance =
    visibleSet.plannedDurationSeconds != null ||
    visibleSet.plannedDistanceMeters != null ||
    visibleSet.actualDurationSeconds != null ||
    visibleSet.actualDistanceMeters != null;
  const hasStrength =
    !hasEndurance ||
    visibleSet.plannedReps != null ||
    visibleSet.plannedWeightKg != null ||
    visibleSet.actualReps != null ||
    visibleSet.actualWeightKg != null;
  const primary = {
    reps: hasStrength,
    weight: hasStrength,
    duration: hasEndurance,
    distance: hasEndurance,
    rpe: visibleSet.targetRpe != null || visibleSet.rpe != null,
    rir: visibleSet.targetRir != null || visibleSet.rir != null,
    rest: visibleSet.restSeconds != null,
    notes: Boolean(visibleSet.notes),
  };
  const hasExtra = fields.some(([, key]) => !primary[key]);
  const invalidExtra = fields.some(([name, key]) => !primary[key] && errors[name]);
  // Keep the input mounted as soon as the user corrects a hidden validation error.
  if (invalidExtra && !expanded) setExpanded(true);
  const showExtra = expanded || invalidExtra;
  const status = saving
    ? 'saving'
    : uncertainWriteUnverified
      ? 'check'
      : reconciling
        ? 'checking'
        : limited
          ? 'wait'
          : visibleSet.status === 'PENDING'
            ? 'pending'
            : visibleSet.status === 'COMPLETED'
              ? 'completed'
              : 'skipped';
  return (
    <View
      style={[
        styles.container,
        editable && isEditing && styles.activeContainer,
        isSaved && !isEditing && styles.savedContainer,
      ]}
    >
      <View style={styles.headingRow}>
        <Text style={styles.title}>{t('title', { n: set.setNumber })}</Text>
        <Text
          testID={`set-status-${set.id}`}
          accessibilityLiveRegion="polite"
          style={
            saving || writingBlocked || limited
              ? styles.caption
              : isSaved
                ? styles.saved
                : styles.caption
          }
        >
          {t(status)}
        </Text>
      </View>
      <SetSummary set={visibleSet} plan />
      {editable && !isSaved && options.previousHint ? (
        <HistoricalSetHint hint={options.previousHint} setId={set.id} />
      ) : null}
      {isSaved ? <SetSummary set={visibleSet} plan={false} /> : null}
      {differences.length > 0 && (
        <Text style={styles.difference} testID={`set-difference-${set.id}`}>
          {t('difference', { values: differences.join(' · ') })}
        </Text>
      )}
      {editable && isSaved && !isEditing ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('editLabel', { n: set.setNumber })}
          testID={`set-edit-${set.id}`}
          disabled={savingDisabled}
          onPress={beginEditing}
          style={styles.editButton}
        >
          <Text style={styles.editText}>{t('edit')}</Text>
        </Pressable>
      ) : null}
      {editable && isEditing ? (
        <>
          <View style={styles.inputs}>
            {fields.map(([name, key, keyboardType]) => {
              if (!primary[key] && !showExtra) return null;
              const error = errors[name]?.message;
              const notes = key === 'notes';
              return (
                <View key={name} style={[styles.field, notes && styles.notesField]}>
                  <Text style={styles.caption}>{t(key)}</Text>
                  <Controller
                    control={control}
                    name={name}
                    render={({ field: { value, onChange, onBlur } }) => (
                      <TextInput
                        accessibilityLabel={t('fieldLabel', {
                          field: t(key === 'weight' ? 'weightLabel' : key),
                          n: set.setNumber,
                        })}
                        testID={`set-${key}-${set.id}`}
                        value={value}
                        onChangeText={onChange}
                        onBlur={onBlur}
                        keyboardType={keyboardType}
                        multiline={notes}
                        editable={!savingDisabled}
                        style={[styles.input, notes && styles.notesInput]}
                      />
                    )}
                  />
                  {error ? (
                    <Text accessibilityRole="alert" style={styles.error}>
                      {t(error)}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>
          {hasExtra ? (
            <Pressable
              testID={`set-more-${set.id}`}
              accessibilityRole="button"
              accessibilityState={{ expanded: showExtra, disabled: savingDisabled || invalidExtra }}
              disabled={savingDisabled || invalidExtra}
              style={styles.editButton}
              onPress={() => setExpanded(!showExtra)}
            >
              <Text style={styles.editText}>{t(showExtra ? 'less' : 'more')}</Text>
            </Pressable>
          ) : null}
          <View style={styles.actions}>
            <Pressable
              testID={`set-complete-${set.id}`}
              accessibilityRole="button"
              disabled={submitDisabled}
              accessibilityState={{ disabled: submitDisabled, busy: saving }}
              style={[styles.button, savingDisabled && styles.disabled]}
              onPress={() => void saveCompleted()}
            >
              <Text style={styles.buttonText}>
                {submitting === 'complete' ? t('confirming') : t('confirm')}
              </Text>
            </Pressable>
            <Pressable
              testID={`set-skip-${set.id}`}
              accessibilityRole="button"
              disabled={submitDisabled}
              accessibilityState={{ disabled: submitDisabled, busy: saving }}
              style={[styles.secondary, savingDisabled && styles.disabled]}
              onPress={() => void skipSet()}
            >
              <Text style={styles.secondaryText}>
                {submitting === 'skip' ? t('skipping') : t('skip')}
              </Text>
            </Pressable>
          </View>
          {isSaved ? (
            <Pressable
              accessibilityRole="button"
              testID={`set-edit-cancel-${set.id}`}
              disabled={savingDisabled}
              onPress={cancelEditing}
            >
              <Text style={styles.caption}>{t('cancel')}</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
      {editable && reviewRequired ? (
        <View>
          <Text accessibilityRole="alert" style={styles.error}>
            {t('reviewLatest')}
          </Text>
          {canReview ? (
            <>
              <Text style={styles.caption}>
                {t('serverVersion')}: {t(visibleSet.status.toLowerCase())}
              </Text>
              <SetSummary set={visibleSet} plan={false} />
            </>
          ) : null}
          <Pressable
            testID={`set-review-latest-${set.id}`}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canReview }}
            disabled={!canReview}
            onPress={() => reviewLatest(false)}
            style={styles.editButton}
          >
            <Text style={styles.editText}>{t('loadLatest')}</Text>
          </Pressable>
          <Pressable
            testID={`set-review-keep-${set.id}`}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canReview }}
            disabled={!canReview}
            onPress={() => reviewLatest(true)}
            style={styles.editButton}
          >
            <Text style={styles.editText}>{t('keepEdits')}</Text>
          </Pressable>
        </View>
      ) : null}
      {uncertainWriteUnverified && !conflict ? (
        <Text accessibilityRole="alert" testID={`set-uncertain-${set.id}`} style={styles.error}>
          {t('unverified')}
        </Text>
      ) : null}
      {limited ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {t('limited')}
        </Text>
      ) : null}
      {saving ? <ActivityIndicator accessibilityLabel={t('savingLabel')} /> : null}
      {errorMessage !== null ? (
        <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.error}>
          {t(errorMessage)}
        </Text>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    container: {
      gap: 8,
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 12,
      padding: 12,
      minWidth: 0,
    },
    activeContainer: { borderColor: palette.primary },
    savedContainer: { backgroundColor: palette.setCompleteBackground, padding: 10, gap: 4 },
    disabled: { opacity: 0.5 },
    title: { fontSize: 15, fontWeight: '600', color: palette.text },
    headingRow: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
    saved: { fontSize: 13, color: palette.setCompleteForeground, fontWeight: '700' },
    editButton: { alignSelf: 'flex-start', paddingVertical: 10, paddingHorizontal: 12 },
    editText: { color: palette.primary, fontWeight: '600' },
    caption: { fontSize: 13, color: palette.muted },
    difference: {
      fontSize: 14,
      fontWeight: '600',
      color: palette.text,
      fontVariant: ['tabular-nums'],
    },
    inputs: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    field: { flexGrow: 1, flexBasis: '45%', minWidth: 104, gap: 4 },
    notesField: { flexBasis: '100%' },
    notesInput: { minHeight: 80, textAlignVertical: 'top', paddingVertical: 10 },
    input: {
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 8,
      backgroundColor: palette.background,
      color: palette.text,
      minHeight: 48,
      paddingHorizontal: 10,
    },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    button: {
      flex: 1,
      minWidth: 120,
      padding: 8,
      backgroundColor: palette.primary,
      borderRadius: 10,
      minHeight: 48,
      justifyContent: 'center',
      alignItems: 'center',
    },
    buttonText: { color: palette.primaryForeground, fontWeight: '700', textAlign: 'center' },
    secondary: {
      flex: 1,
      minWidth: 100,
      padding: 8,
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 10,
      minHeight: 48,
      justifyContent: 'center',
      alignItems: 'center',
    },
    secondaryText: { color: palette.text, fontWeight: '600', textAlign: 'center' },
    error: { color: palette.error, fontSize: 13 },
  }),
);
