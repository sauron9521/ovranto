import { useEffect, useRef, useState } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'expo-router';
import { useFieldArray, useForm } from 'react-hook-form';
import {
  mobileMultiWorkoutFormSchema,
  type MobileMultiWorkoutForm,
} from '@/features/workouts/create-schema';
import { useCreateMultiMobileWorkout } from '@/features/workouts/create';
import type { OfflineDraftLifecycle } from '@/features/workouts/draft-lifecycle';
import { useWorkoutDraftForm } from './use-workout-draft-form';

/** Screen-local form orchestration; mutation owns request idempotency. */
export function useCreateWorkoutForm(
  lifecycle?: OfflineDraftLifecycle,
  initial?: MobileMultiWorkoutForm,
) {
  const router = useRouter();
  const submitLock = useRef(false);
  const attempted = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const [submissionStarted, setSubmissionStarted] = useState(false);
  const createWorkout = useCreateMultiMobileWorkout(() => {
    attempted.current = true;
    setSubmissionStarted(true);
  });
  const form = useForm<MobileMultiWorkoutForm>({
    resolver: zodResolver(mobileMultiWorkoutFormSchema),
    defaultValues: initial ?? {
      title: '',
      exercises: [{ exerciseId: '', sets: [{ reps: '10', weightKg: '' }] }],
    },
  });
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = form;
  const { fields, append, remove, move } = useFieldArray({ control, name: 'exercises' });
  const draft = useWorkoutDraftForm(form, submitLock, attempted, lifecycle);
  const disabled = isSubmitting || createWorkout.isPending || draft.busy;

  const onValidSubmit = async (values: MobileMultiWorkoutForm) => {
    if (
      !active.current ||
      draft.blocksSubmission() ||
      !onlineManager.isOnline() ||
      createWorkout.limited
    )
      return;
    try {
      const id = await createWorkout.mutateAsync(values);
      if (!active.current) return;
      if (initial) router.replace({ pathname: '/workouts/[id]', params: { id } });
      else router.back();
    } catch {
      // Preserve form values for correction or an idempotent manual retry.
    }
  };

  const submit = () => {
    // Acquire before asynchronous RHF validation, not only before mutation.
    if (submitLock.current || draft.blocksSubmission()) return;
    if (!onlineManager.isOnline() || createWorkout.limited) return;
    submitLock.current = true;
    void handleSubmit(onValidSubmit)().finally(() => {
      submitLock.current = false;
    });
  };
  return {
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
  };
}
