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
import { workoutStatusLabel } from '@/features/workouts/presentation';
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
  failure: string | null;
  onSave: (title: string) => void;
};

/** Keyed by the server title, so successful PATCH resets the local input. */
function WorkoutTitleEditor({ title, disabled, pending, failure, onSave }: TitleEditorProps) {
  const styles = useStyles();
  const [editedTitle, setEditedTitle] = useState(title);
  const normalized = editedTitle.trim();
  const error = workoutTitleError(editedTitle);
  const saveDisabled = disabled || Boolean(error) || normalized === title;

  return (
    <View style={styles.editor}>
      <TextInput
        accessibilityLabel="Нова назва тренування"
        testID="workout-title-edit"
        value={editedTitle}
        onChangeText={setEditedTitle}
        maxLength={120}
        editable={!disabled}
        style={styles.titleInput}
      />
      {error && normalized !== title ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Зберегти назву"
        accessibilityState={{ disabled: saveDisabled }}
        disabled={saveDisabled}
        style={styles.button}
        onPress={() => onSave(normalized)}
      >
        <Text style={styles.buttonText}>{pending ? 'Зберігаємо…' : 'Зберегти назву'}</Text>
      </Pressable>
      {failure ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {failure}
        </Text>
      ) : null}
    </View>
  );
}

const subscribeOnline = (listener: () => void) => onlineManager.subscribe(listener);
const getOnline = () => onlineManager.isOnline();

export function WorkoutDetailsScreen({ id }: { id: string }) {
  const styles = useStyles();
  const intl = useIntl();
  const t = (key: string) => intl.formatMessage({ id: `mobile.workout.${key}` });
  const router = useRouter();
  const { account, capabilities } = useAuth();
  const online = useSyncExternalStore(subscribeOnline, getOnline, getOnline);
  const {
    details,
    transition,
    titleUpdate,
    cancellation,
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
  const [denied, setDenied] = useState<string | null>(null);
  const histories = usePreviousSetHints(details.isError ? undefined : workout);
  const accountId = useAppSettings((state) => state.settings.accountId);
  const autoCollapse = useAppSettings((state) => state.settings.autoCollapseExercises);
  const showComparison = Boolean(
    workout?.status === 'COMPLETED' &&
    workout.id === id &&
    accountId &&
    workout.athleteId === accountId &&
    account?.id === accountId &&
    hasAthleteAccess(capabilities) &&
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
          Перевіряємо актуальний стан підходів…
        </Text>
      ) : null}
      {details.isError ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {details.error.message}
        </Text>
      ) : null}

      {workout && !details.isError ? (
        <>
          <Text style={styles.title}>{workout.title}</Text>
          <Text style={styles.muted}>{workoutStatusLabel(workout.status)}</Text>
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
              failure={titleUpdate.isError ? titleUpdate.error.message : null}
              onSave={saveTitle}
            />
          ) : null}
          {workout.status === 'IN_PROGRESS' ? (
            <>
              <Text accessibilityRole="summary" style={styles.muted}>
                Підходи: {progress.completed} виконано, {progress.skipped} пропущено,{' '}
                {progress.pending} очікують
              </Text>
              <View
                accessibilityRole="progressbar"
                accessibilityLabel="Опрацьовано підходів"
                accessibilityValue={{ min: 0, max: 100, now: percent }}
                testID="workout-set-progress"
                style={styles.progressTrack}
              >
                <View style={[styles.progressFill, { width: `${percent}%` }]} />
              </View>
              <Text style={styles.muted}>
                Опрацьовано: {processed} / {total} · {percent}%
              </Text>
              {pendingSet !== null || uncertain ? (
                <Text
                  accessibilityLiveRegion="polite"
                  testID="workout-write-blocked"
                  style={styles.muted}
                >
                  {uncertain
                    ? 'Потрібна перевірка стану підходу із сервера.'
                    : 'Дочекайтеся збереження підходу.'}
                </Text>
              ) : null}
              {uncertain ? (
                <Pressable
                  accessibilityRole="button"
                  testID="workout-verify-sets"
                  disabled={reconciling}
                  accessibilityState={{ disabled: reconciling, busy: reconciling }}
                  onPress={() => void details.refetch()}
                  style={styles.cancelButton}
                >
                  <Text style={styles.muted}>Перевірити стан із сервера</Text>
                </Pressable>
              ) : null}
              {!completionAllowed ? (
                <Text style={styles.muted}>
                  Для завершення потрібен хоча б один виконаний підхід і жодного незавершеного.
                </Text>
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
                  editable={workout.status === 'IN_PROGRESS'}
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
              accessibilityLabel="Скасувати тренування"
              accessibilityState={{ disabled: busy }}
              testID="workout-cancel"
              disabled={busy}
              onPress={confirmCancellation}
              style={styles.cancelButton}
            >
              <Text style={styles.cancelText}>Скасувати тренування</Text>
            </Pressable>
          ) : null}
          {cancellation.isError ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {cancellation.error.message}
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
                disabled={!online || actionDisabled}
                accessibilityState={{ disabled: !online || actionDisabled }}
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
              disabled={actionDisabled || (nextAction === 'complete' && !online)}
              accessibilityState={{
                disabled: actionDisabled || (nextAction === 'complete' && !online),
              }}
              onPress={runTransition}
            >
              <Text style={styles.buttonText}>
                {transition.isPending
                  ? 'Зберігаємо…'
                  : nextAction === 'start'
                    ? 'Почати тренування'
                    : 'Завершити тренування'}
              </Text>
            </Pressable>
          ) : null}
          {transition.isError ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {transition.error.message}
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
