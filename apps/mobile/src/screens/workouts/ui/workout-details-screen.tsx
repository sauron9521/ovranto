import { useState, useSyncExternalStore } from 'react';
import { useRouter } from 'expo-router';
import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { useIntl } from 'react-intl';
import { onlineManager } from '@tanstack/react-query';
import {
  ActivityIndicator,
  Pressable,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { workoutTitleError } from '@/features/workouts/title-policy';
import type { WorkoutState } from '@/features/workouts/presentation';
import { usePreviousSetHints } from '@/features/workouts/previous-set-query';
import { previousSetHint } from '@/features/workouts/previous-sets';
import { RestTimer } from '@/features/workouts/timer-view';
import { useWorkoutDetails } from '../model/use-workout-details';
import { createThemedStyles } from '@/shared/config/theme-provider';
import { useAppSettings } from '@/features/app-settings';
import { WorkoutResultExport } from './workout-result-export';
import { WorkoutComparison } from './workout-comparison';
import { WorkoutExerciseCard } from './workout-exercise-card';
import { WorkoutSetRow } from './workout-set-row';

type TitleEditorProps = {
  title: string;
  disabled: boolean;
  pending: boolean;
  saveBlocked: boolean;
  failure: string | null;
  onSave: (title: string) => void;
};

/** Keyed by the server title, so successful PATCH resets the local input. */
function WorkoutTitleEditor({
  title,
  disabled,
  pending,
  saveBlocked,
  failure,
  onSave,
}: TitleEditorProps) {
  const styles = useStyles();
  const intl = useIntl();
  const saveLabel = intl.formatMessage({ id: 'mobile.workout.saveTitle' });
  const [editedTitle, setEditedTitle] = useState(title);
  const normalized = editedTitle.trim();
  const error = workoutTitleError(editedTitle);
  const saveDisabled = disabled || saveBlocked || Boolean(error) || normalized === title;

  return (
    <View style={styles.editor}>
      <TextInput
        accessibilityLabel={intl.formatMessage({ id: 'mobile.workout.newTitle' })}
        testID="workout-title-edit"
        value={editedTitle}
        onChangeText={setEditedTitle}
        maxLength={120}
        editable={!disabled}
        style={styles.titleInput}
      />
      {error && normalized !== title ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {intl.formatMessage({ id: error })}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={saveLabel}
        accessibilityState={{ disabled: saveDisabled, busy: pending }}
        disabled={saveDisabled}
        style={styles.button}
        onPress={() => onSave(normalized)}
      >
        <Text style={styles.buttonText}>
          {pending ? intl.formatMessage({ id: 'mobile.workout.savingTitle' }) : saveLabel}
        </Text>
      </Pressable>
      {failure ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
          {failure}
        </Text>
      ) : null}
    </View>
  );
}

const statusKeys = {
  PLANNED: 'statusPlanned',
  IN_PROGRESS: 'statusActive',
  COMPLETED: 'statusCompleted',
  CANCELLED: 'statusCancelled',
} as const satisfies Record<WorkoutState, string>;
const subscribeOnline = (listener: () => void) => onlineManager.subscribe(listener);
const getOnline = () => onlineManager.isOnline();

export function WorkoutDetailsScreen({ id }: { id: string }) {
  const styles = useStyles();
  const intl = useIntl();
  const t = (key: string, values?: Record<string, number>) =>
    intl.formatMessage({ id: `mobile.workout.${key}` }, values);
  const router = useRouter();
  const { account, capabilities } = useAuth();
  const online = useSyncExternalStore(subscribeOnline, getOnline, getOnline);
  const {
    details,
    transition,
    titleUpdate,
    cancellation,
    verifyWrite,
    workout,
    progress,
    total,
    processed,
    percent,
    completionAllowed,
    reconciling,
    busy,
    pendingSet,
    uncertain,
    nextAction,
    actionDisabled,
    editBlocked,
    openEdits,
    reviewCurrent,
    confirmCompletion,
    cancelCompletion,
    beginSetEdit,
    endSetEdit,
    saveTitle,
    confirmCancellation,
    runTransition,
    isSetActionBlocked,
    beginSetWrite,
    settleSetWrite,
    startRest,
  } = useWorkoutDetails(id);
  const writeMessage = (failure: typeof titleUpdate.failure) => {
    if (!failure) return null;
    const { code, seconds } = failure;
    const prefix =
      code === 'session' || code === 'unavailable' || code === 'throttled'
        ? 'mobile.planning.failure.'
        : 'mobile.workout.edit.';
    return intl.formatMessage({ id: prefix + code }, { seconds });
  };
  const cancelDisabled = busy || !online || cancellation.limited;
  const [denied, setDenied] = useState<string | null>(null);
  const histories = usePreviousSetHints(details.isError ? undefined : workout);
  const accountId = useAppSettings((state) => state.settings.accountId);
  const autoCollapse = useAppSettings((state) => state.settings.autoCollapseExercises);
  const canManage = Boolean(
    workout?.id === id &&
    accountId &&
    account?.id === accountId &&
    workout.athleteId === accountId &&
    hasAthleteAccess(capabilities),
  );
  const canRecordSets = canManage && workout?.status === 'IN_PROGRESS';
  const transitionDisabled = !online || !canManage || actionDisabled;
  const showComparison = Boolean(
    canManage &&
    workout?.status === 'COMPLETED' &&
    total > 0 &&
    !details.isError &&
    !reconciling &&
    !uncertain,
  );
  const exportKey = JSON.stringify([accountId, id]);
  if (denied === exportKey)
    return (
      <View style={styles.content}>
        <Text accessibilityRole="alert" style={styles.error}>
          {intl.formatMessage({ id: 'workouts.resultExport.denied' })}
        </Text>
      </View>
    );

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      alwaysBounceVertical={false}
      testID="workout-details-scroll"
    >
      {details.isPending ? <ActivityIndicator accessibilityLabel="Завантаження" /> : null}
      {reconciling ? (
        <Text accessibilityLiveRegion="polite" testID="workout-reconciling" style={styles.muted}>
          {t('checkingSets')}
        </Text>
      ) : null}
      {verifyWrite || uncertain ? (
        <View>
          <Text
            testID={uncertain ? 'workout-write-blocked' : undefined}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={styles.error}
          >
            {details.isError
              ? t('verifyFailed')
              : uncertain
                ? t('verifySetsHint')
                : writeMessage(
                    transition.needsRead
                      ? transition.failure
                      : titleUpdate.needsRead
                        ? titleUpdate.failure
                        : cancellation.failure,
                  )}
          </Text>
          <Pressable
            testID={uncertain ? 'workout-verify-sets' : 'workout-verify-edit'}
            accessibilityRole="button"
            disabled={!online || reconciling}
            accessibilityState={{ disabled: !online || reconciling, busy: reconciling }}
            style={styles.button}
            onPress={() => void details.refetch()}
          >
            <Text style={styles.buttonText}>{t(uncertain ? 'verifySets' : 'verifyEdit')}</Text>
          </Pressable>
        </View>
      ) : null}
      {details.isError && !verifyWrite && !uncertain ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {details.error.message}
        </Text>
      ) : null}

      {workout && !details.isError ? (
        <>
          <Text style={styles.title}>{workout.title}</Text>
          {!online && (workout.status === 'PLANNED' || workout.status === 'IN_PROGRESS') ? (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {t(workout.status === 'IN_PROGRESS' ? 'activeOffline' : 'editOffline')}
            </Text>
          ) : null}
          <Text style={styles.muted}>
            {intl.formatMessage({ id: 'mobile.workoutList.' + statusKeys[workout.status] })}
          </Text>
          {workout.notes ? <Text style={styles.muted}>{workout.notes}</Text> : null}
          {showComparison && (
            <WorkoutComparison
              exercises={workout.exercises}
              completed={progress.completed}
              skipped={progress.skipped}
            />
          )}
          {workout.status === 'COMPLETED' &&
            workout.id === id &&
            accountId &&
            workout.athleteId === accountId && (
              <>
                {account?.id === accountId &&
                  hasAthleteAccess(capabilities) &&
                  workout.exercises.length > 0 && (
                    <Pressable
                      testID="workout-repeat"
                      accessibilityRole="button"
                      onPress={() =>
                        router.push({ pathname: '/workouts/new', params: { repeatFrom: id } })
                      }
                      style={styles.button}
                    >
                      <Text style={styles.buttonText}>{t('repeat')}</Text>
                    </Pressable>
                  )}
                <WorkoutResultExport
                  key={exportKey + intl.locale}
                  owner={accountId}
                  id={id}
                  onDenied={() => setDenied(exportKey)}
                />
              </>
            )}
          {workout.status === 'PLANNED' ? (
            <WorkoutTitleEditor
              key={`${id}:${workout.title}`}
              title={workout.title}
              disabled={busy}
              pending={titleUpdate.isPending}
              saveBlocked={!online || titleUpdate.limited}
              failure={titleUpdate.needsRead ? null : writeMessage(titleUpdate.failure)}
              onSave={saveTitle}
            />
          ) : null}
          {workout.status === 'IN_PROGRESS' ? (
            <>
              <Text accessibilityRole="summary" style={styles.muted}>
                {t('setProgress', {
                  completed: progress.completed,
                  skipped: progress.skipped,
                  pending: progress.pending,
                })}
              </Text>
              <View
                accessibilityRole="progressbar"
                accessibilityLabel={t('setProgressLabel')}
                accessibilityValue={{ min: 0, max: 100, now: percent }}
                testID="workout-set-progress"
                style={styles.progressTrack}
              >
                <View style={[styles.progressFill, { width: `${percent}%` }]} />
              </View>
              <Text style={styles.muted}>{t('processed', { processed, total, percent })}</Text>
              {pendingSet !== null ? (
                <Text
                  accessibilityLiveRegion="polite"
                  testID="workout-write-blocked"
                  style={styles.muted}
                >
                  {t('savingSet')}
                </Text>
              ) : null}
              {!completionAllowed ? (
                <Text style={styles.muted}>{t('completionRequired')}</Text>
              ) : null}
              {editBlocked ? (
                <Text
                  testID="workout-edit-blocked"
                  accessibilityLiveRegion="polite"
                  style={styles.muted}
                >
                  {t('finishEditBlocked')}
                </Text>
              ) : null}
              <RestTimer key={id} workoutId={id} />
            </>
          ) : null}
          {workout.exercises.map((exercise) => (
            <WorkoutExerciseCard
              key={`${accountId}:${id}:${exercise.id}`}
              exercise={exercise}
              active={Boolean(
                accountId && workout.athleteId === accountId && workout.status === 'IN_PROGRESS',
              )}
              autoCollapse={autoCollapse}
              confirmed={
                !reconciling &&
                !uncertain &&
                !exercise.sets.some((set) => set.id === pendingSet || openEdits.has(set.id))
              }
            >
              {exercise.sets.map((set) => (
                <WorkoutSetRow
                  key={set.id}
                  workoutId={id}
                  set={set}
                  previousHint={
                    exercise.exerciseTypeSnapshot === 'STRENGTH'
                      ? previousSetHint(histories.get(exercise.exerciseId), set)
                      : undefined
                  }
                  online={online}
                  editable={canRecordSets}
                  showComparison={showComparison}
                  reconciling={reconciling}
                  actionBlocked={isSetActionBlocked(set.id)}
                  onEditStart={beginSetEdit}
                  onEditEnd={endSetEdit}
                  onWriteStart={beginSetWrite}
                  onWriteSettled={settleSetWrite}
                  onNewCompletion={startRest}
                  canonicalSnapshotAt={details.dataUpdatedAt}
                  canonicalReadVersion={details.canonicalReadVersion}
                />
              ))}
            </WorkoutExerciseCard>
          ))}
          {workout.status === 'PLANNED' || workout.status === 'IN_PROGRESS' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('cancelAction')}
              accessibilityState={{ disabled: cancelDisabled, busy: cancellation.isPending }}
              testID="workout-cancel"
              disabled={cancelDisabled}
              onPress={confirmCancellation}
              style={styles.cancelButton}
            >
              <Text style={styles.cancelText}>
                {t(cancellation.isPending ? 'cancelling' : 'cancelAction')}
              </Text>
            </Pressable>
          ) : null}
          {cancellation.failure &&
          !cancellation.needsRead &&
          (workout.status === 'PLANNED' || workout.status === 'IN_PROGRESS') ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
              {writeMessage(cancellation.failure)}
            </Text>
          ) : null}
          {reviewCurrent ? (
            <View testID="workout-completion-review" style={styles.review}>
              <Text accessibilityRole="header" style={styles.reviewTitle}>
                {t('finishReviewTitle')}
              </Text>
              <Text style={styles.muted}>
                {intl.formatMessage(
                  { id: 'mobile.workout.finishReviewSummary' },
                  { completed: progress.completed, skipped: progress.skipped },
                )}
              </Text>
              <Pressable
                accessibilityRole="button"
                testID="workout-confirm-completion"
                disabled={transitionDisabled}
                accessibilityState={{ disabled: transitionDisabled }}
                onPress={confirmCompletion}
                style={styles.button}
              >
                <Text style={styles.buttonText}>{t('finishReviewConfirm')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                testID="workout-cancel-completion"
                onPress={cancelCompletion}
                style={styles.cancelButton}
              >
                <Text style={styles.muted}>{t('finishReviewCancel')}</Text>
              </Pressable>
            </View>
          ) : nextAction ? (
            <Pressable
              accessibilityRole="button"
              testID="workout-status-action"
              style={styles.button}
              disabled={transitionDisabled}
              accessibilityState={{ disabled: transitionDisabled, busy: transition.isPending }}
              onPress={runTransition}
            >
              <Text style={styles.buttonText}>
                {t(transition.isPending ? 'savingStatus' : nextAction)}
              </Text>
            </Pressable>
          ) : null}
          {nextAction && transition.failure && !transition.needsRead ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
              {transition.failure.code === 'validation'
                ? t('transitionRejected')
                : writeMessage(transition.failure)}
            </Text>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const useStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 24, gap: 16 },
    title: { fontSize: 26, fontWeight: '700', color: palette.text },
    muted: { fontSize: 14, color: palette.muted },
    error: { fontSize: 14, color: palette.error },
    progressTrack: {
      height: 8,
      backgroundColor: palette.border,
      borderRadius: 4,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', backgroundColor: palette.primary, borderRadius: 4 },
    editor: { gap: 10 },
    titleInput: {
      color: palette.text,
      padding: 12,
      borderRadius: 10,
      borderColor: palette.border,
      borderWidth: 1,
      minHeight: 48,
    },
    cancelButton: {
      borderColor: palette.border,
      borderWidth: 1,
      padding: 15,
      borderRadius: 10,
      alignItems: 'center',
      minHeight: 48,
    },
    cancelText: { color: palette.error, fontWeight: '600' },
    review: {
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 14,
      padding: 16,
      gap: 12,
      backgroundColor: palette.surface,
    },
    reviewTitle: { color: palette.text, fontSize: 18, fontWeight: '600' },
    button: {
      backgroundColor: palette.primary,
      borderRadius: 12,
      padding: 16,
      alignItems: 'center',
    },
    buttonText: { fontWeight: '700', color: palette.primaryForeground },
  }),
);
