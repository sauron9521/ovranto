import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useStore } from 'zustand';
import { useIntl } from 'react-intl';
import { Alert } from 'react-native';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { canCompleteWorkout, workoutSetProgress } from '@ovranto/domain';
import { useAppSettings } from '@/features/app-settings';
import { useCancelWorkout, useUpdateWorkoutTitle } from '@/features/workouts/edit';
import {
  useWorkoutDetailsQuery,
  useWorkoutTransition,
  type WorkoutTransition,
  type WorkoutDetails,
} from '@/features/workouts/details';
import { useWorkoutKeepAwake } from '@/features/workouts/keep-awake';
import { useRestTimerStore } from '@/features/workouts/timer';

/** Screen-scoped orchestration: coordinate set writes, workout actions and rest events. */
export function useWorkoutDetails(id: string) {
  const accountId = useAppSettings((state) => state.settings.accountId);
  const restDuration = useAppSettings((state) => state.settings.restDuration);
  const keepWorkoutScreenAwake = useAppSettings((state) => state.settings.keepWorkoutScreenAwake);
  const shouldAutoStartRestTimer = useAppSettings((state) => state.shouldAutoStartRestTimer);
  const confirmWorkoutCompletion = useAppSettings(
    (state) => state.settings.confirmWorkoutCompletion,
  );
  const details = useWorkoutDetailsQuery(id);
  const transition = useWorkoutTransition(id, details.canonicalReadVersion);
  const intl = useIntl();
  const titleUpdate = useUpdateWorkoutTitle(id, details.canonicalReadVersion);
  const cancellation = useCancelWorkout(id, details.canonicalReadVersion);
  const verifyWrite = transition.needsRead || titleUpdate.needsRead || cancellation.needsRead;
  const reviewEpoch = useRef(0);
  const writeLock = useRef(false);
  const setWriteLock = useRef<string | null>(null);
  const requiredRead = useRef<number | null>(null);
  const [pendingSet, setPendingSet] = useState<string | null>(null);
  const [requiredReadVersion, setRequiredReadVersion] = useState<number | null>(null);
  const [actionLocked, setActionLocked] = useState(false);
  const editingSets = useRef(new Set<string>());
  const [openEdits, setOpenEdits] = useState<ReadonlySet<string>>(() => new Set());
  const [review, setReview] = useState<{
    accountId: string;
    workoutId: string;
    snapshot: WorkoutDetails;
    readVersion: number;
    updatedAt: number;
    current: () => boolean;
  } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!accountId || !id) return;
      const invalidateReview = () => {
        reviewEpoch.current++;
        setReview(null);
      };
      const unsubscribeOnline = onlineManager.subscribe((online) => {
        if (!online) invalidateReview();
      });
      const unsubscribeFocus = focusManager.subscribe((focused) => {
        if (!focused) invalidateReview();
      });
      return () => {
        unsubscribeOnline();
        unsubscribeFocus();
        invalidateReview();
      };
    }, [accountId, id]),
  );
  const workout = details.data;
  const restStore = useRestTimerStore();
  const restScope = useStore(restStore, (state) =>
    state.timer?.scope.workoutId === id ? state.timer.scope : null,
  );
  const active = Boolean(accountId && !details.isError && workout?.status === 'IN_PROGRESS');
  useFocusEffect(
    useCallback(() => {
      if (active) restStore.getState().selectWorkout(id, restDuration);
    }, [active, id, restStore, restDuration]),
  );
  useEffect(() => {
    if (workout && !details.isError && workout.status !== 'IN_PROGRESS') {
      restStore.getState().clearWorkout(id);
    }
  }, [details.isError, id, restStore, workout]);

  useWorkoutKeepAwake(
    Boolean(
      accountId && keepWorkoutScreenAwake && !details.isError && workout?.status === 'IN_PROGRESS',
    ),
  );
  const allSets = workout?.exercises.flatMap((exercise) => exercise.sets) ?? [];
  const progress = workoutSetProgress(allSets);
  const completionAllowed = canCompleteWorkout(allSets);
  const reconciling = details.isFetching && !details.isPending;
  const readVersion = details.canonicalReadVersion ?? 0;
  const uncertain = requiredReadVersion !== null && readVersion <= requiredReadVersion;
  const actionBusy =
    verifyWrite ||
    transition.isPending ||
    titleUpdate.isPending ||
    cancellation.isPending ||
    actionLocked ||
    reconciling;
  const busy = actionBusy || pendingSet !== null || uncertain;
  const setWritesBlocked = () =>
    verifyWrite ||
    setWriteLock.current !== null ||
    (requiredRead.current !== null && readVersion <= requiredRead.current);
  const beginSetEdit = useCallback((setId: string) => {
    if (writeLock.current || setWriteLock.current !== null) return false;
    editingSets.current.add(setId);
    setOpenEdits(new Set(editingSets.current));
    setReview(null);
    return true;
  }, []);
  const endSetEdit = useCallback((setId: string) => {
    if (editingSets.current.delete(setId)) setOpenEdits(new Set(editingSets.current));
  }, []);
  const beginSetWrite = (setId: string) => {
    if (writeLock.current || actionBusy || setWritesBlocked() || workout?.status !== 'IN_PROGRESS')
      return false;
    setReview(null);
    setWriteLock.current = setId;
    setPendingSet(setId);
    return true;
  };
  const settleSetWrite = (setId: string, required: number | null) => {
    if (setWriteLock.current !== setId) return;
    requiredRead.current = required;
    setRequiredReadVersion(required);
    setWriteLock.current = null;
    setPendingSet(null);
  };
  const startRest = () => {
    if (!restScope || !shouldAutoStartRestTimer()) return;
    restStore.getState().start(restScope, Date.now());
  };
  const total = allSets.length;
  const processed = progress.completed + progress.skipped;
  const percent = total ? Math.round((processed / total) * 100) : 0;
  const cancellable = workout?.status === 'PLANNED' || workout?.status === 'IN_PROGRESS';
  const releaseLock = () => {
    writeLock.current = false;
    setActionLocked(false);
  };

  const saveTitle = (title: string) => {
    if (
      titleUpdate.limited ||
      writeLock.current ||
      setWritesBlocked() ||
      busy ||
      workout?.status !== 'PLANNED'
    )
      return;
    writeLock.current = true;
    setActionLocked(true);
    titleUpdate.mutate(title, { canSend: details.captureEditGuard(), onSettled: releaseLock });
  };

  const confirmCancellation = () => {
    if (
      cancellation.limited ||
      writeLock.current ||
      setWritesBlocked() ||
      busy ||
      !cancellable ||
      !onlineManager.isOnline()
    )
      return;
    const epoch = reviewEpoch.current;
    const current = details.captureEditGuard();
    const canSend = () => epoch === reviewEpoch.current && focusManager.isFocused() && current();
    if (!canSend()) return;
    let handled = false;
    writeLock.current = true;
    setActionLocked(true);
    setReview(null);
    Alert.alert(
      intl.formatMessage({ id: 'mobile.workout.cancelTitle' }),
      intl.formatMessage({ id: 'mobile.workout.cancelWarning' }),
      [
        {
          text: intl.formatMessage({ id: 'mobile.workout.cancelBack' }),
          style: 'cancel',
          onPress: () => {
            if (handled) return;
            handled = true;
            releaseLock();
          },
        },
        {
          text: intl.formatMessage({ id: 'mobile.workout.cancelAction' }),
          style: 'destructive',
          onPress: () => {
            if (handled) return;
            handled = true;
            if (!canSend() || !onlineManager.isOnline()) {
              releaseLock();
              return;
            }
            cancellation.mutate(undefined, {
              canSend,
              onSettled: releaseLock,
            });
          },
        },
      ],
      { cancelable: false },
    );
  };
  const nextAction: WorkoutTransition | null =
    workout?.status === 'PLANNED' ? 'start' : workout?.status === 'IN_PROGRESS' ? 'complete' : null;

  const editBlocked = openEdits.size > 0;
  const actionDisabled =
    busy ||
    transition.limited ||
    (nextAction === 'complete' && (!completionAllowed || editBlocked));
  const reviewCurrent = Boolean(
    review &&
    confirmWorkoutCompletion !== false &&
    !actionDisabled &&
    !details.isError &&
    nextAction === 'complete' &&
    review.accountId === accountId &&
    review.workoutId === id &&
    review.snapshot === workout &&
    review.readVersion === readVersion &&
    review.updatedAt === details.dataUpdatedAt,
  );
  // A changed authoritative view invalidates the old consent, even if all sets
  // happen to be completed again later.
  if (review && !reviewCurrent) setReview(null);

  const submit = (action: WorkoutTransition, current: () => boolean) => {
    const epoch = reviewEpoch.current;
    const canSend = () => epoch === reviewEpoch.current && focusManager.isFocused() && current();
    writeLock.current = true;
    setActionLocked(true);
    setReview(null);
    transition.mutate(action, { onSettled: releaseLock, canSend });
  };
  const mayTransition = () =>
    Boolean(
      nextAction &&
      accountId &&
      workout?.athleteId === accountId &&
      workout.id === id &&
      onlineManager.isOnline() &&
      focusManager.isFocused() &&
      !details.isError &&
      !writeLock.current &&
      !setWritesBlocked() &&
      !actionDisabled,
    );
  const runTransition = () => {
    if (!mayTransition() || !nextAction) return;
    if (nextAction === 'start') {
      const current = details.captureEditGuard();
      if (current()) submit('start', current);
      return;
    }
    if (!accountId || !workout || editingSets.current.size) return;
    const current = details.captureCompletionGuard();
    if (!current()) return;
    if (confirmWorkoutCompletion !== false) {
      setReview({
        accountId,
        workoutId: id,
        snapshot: workout,
        readVersion,
        updatedAt: details.dataUpdatedAt,
        current,
      });
    } else {
      submit('complete', current);
    }
  };
  const confirmCompletion = () => {
    if (
      !reviewCurrent ||
      !review ||
      !mayTransition() ||
      editingSets.current.size ||
      !review.current()
    ) {
      setReview(null);
      return;
    }
    submit('complete', review.current);
  };
  const isSetActionBlocked = (setId: string) =>
    actionBusy || (pendingSet !== null && pendingSet !== setId) || uncertain;

  return {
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
    cancelCompletion: () => setReview(null),
    beginSetEdit,
    endSetEdit,
    saveTitle,
    confirmCancellation,
    runTransition,
    isSetActionBlocked,
    beginSetWrite,
    settleSetWrite,
    startRest,
  };
}
