'use client';

import type { Locale } from '@ovranto/i18n';
import { Button, Input } from '@ovranto/ui-web';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { useRef, useState, type SubmitEvent } from 'react';

import { getTrainerCopy } from '@/shared/i18n/copy';
import {
  createTrainerDraft,
  validateTrainerDraft,
  type CreateTrainerDraftResult,
  type DraftFieldErrors,
} from '../lib/create-trainer-draft';

export function TrainerCreateDraftForm() {
  const t = getTrainerCopy(useLocale() as Locale);
  const attempt = useRef(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<DraftFieldErrors>({});
  const [result, setResult] = useState<CreateTrainerDraftResult | null>(null);
  const canRetry = result?.kind === 'invalid' || result?.kind === 'rate_limited';
  const blocked = pending || (result !== null && !canRetry);

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attempt.current) return;

    const form = event.currentTarget;
    const values = new FormData(form);
    const { errors: fieldErrors, body } = validateTrainerDraft({
      title: String(values.get('title') ?? ''),
      description: String(values.get('description') ?? ''),
      durationWeeks: String(values.get('durationWeeks') ?? ''),
    });
    setErrors(fieldErrors);
    setResult(null);
    const invalidField = Object.keys(fieldErrors)[0];
    if (invalidField) {
      const input = form.elements.namedItem(invalidField);
      if (input instanceof HTMLElement) input.focus();
      return;
    }

    attempt.current = true;
    setPending(true);
    const outcome = await createTrainerDraft(body);
    setResult(outcome);
    setPending(false);
    if (outcome.kind === 'invalid' || outcome.kind === 'rate_limited') attempt.current = false;
  }

  const feedback = {
    invalid: t.programDraftRejected,
    rate_limited: t.programDraftRateLimited,
    unauthenticated: t.programAssignUnauthenticated,
    forbidden: t.trainerAccessDenied,
    uncertain: t.programDraftUncertain,
  };

  return (
    <form
      method="post"
      onSubmit={save}
      noValidate
      className="space-y-5 rounded-xl border border-border bg-card p-5 sm:p-7"
    >
      <fieldset disabled={blocked} className="space-y-5">
        <div className="space-y-2">
          <label htmlFor="trainer-draft-title" className="text-sm font-medium">
            {t.programDraftName}
          </label>
          <Input
            id="trainer-draft-title"
            name="title"
            required
            minLength={2}
            maxLength={120}
            className="h-11"
            aria-invalid={errors.title || undefined}
            aria-describedby={errors.title ? 'trainer-draft-title-error' : undefined}
          />
          {errors.title && (
            <p id="trainer-draft-title-error" role="alert" className="text-sm text-destructive">
              {t.programDraftNameError}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <label htmlFor="trainer-draft-description" className="text-sm font-medium">
            {t.programDraftDescription}
          </label>
          <textarea
            id="trainer-draft-description"
            name="description"
            maxLength={5000}
            rows={4}
            className="block w-full rounded-lg border border-input bg-background p-3"
            aria-invalid={errors.description || undefined}
            aria-describedby={errors.description ? 'trainer-draft-description-error' : undefined}
          />
          {errors.description && (
            <p
              id="trainer-draft-description-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {t.programDraftDescriptionError}
            </p>
          )}
        </div>
        <div className="max-w-xs space-y-2">
          <label htmlFor="trainer-draft-duration" className="text-sm font-medium">
            {t.programDraftWeeks}
          </label>
          <Input
            id="trainer-draft-duration"
            name="durationWeeks"
            inputMode="numeric"
            className="h-11"
            aria-invalid={errors.durationWeeks || undefined}
            aria-describedby={
              errors.durationWeeks ? 'trainer-draft-duration-error' : 'trainer-draft-duration-hint'
            }
          />
          {errors.durationWeeks ? (
            <p id="trainer-draft-duration-error" role="alert" className="text-sm text-destructive">
              {t.programDraftWeeksError}
            </p>
          ) : (
            <p id="trainer-draft-duration-hint" className="text-sm text-muted-foreground">
              {t.programDraftWeeksLimit}
            </p>
          )}
        </div>
        <Button type="submit" size="touch" disabled={blocked}>
          {pending ? t.programDraftSaving : t.programDraftSave}
        </Button>
      </fieldset>

      <p role="status" className="text-sm">
        {pending ? t.programDraftSaving : result?.kind === 'created' ? t.programDraftSaved : null}
      </p>
      {result && result.kind !== 'created' && (
        <p role="alert" className="text-sm text-destructive">
          {feedback[result.kind]}
        </p>
      )}
      {result?.kind === 'created' && (
        <Button asChild size="touch" variant="outline">
          <Link href={'/workspace/programs/' + result.programId} prefetch={false}>
            {t.programDraftOpen}
          </Link>
        </Button>
      )}
      {result?.kind === 'uncertain' && (
        <Button asChild size="touch" variant="outline">
          <Link href="/workspace/programs?status=DRAFT" prefetch={false}>
            {t.programLibraryOpen}
          </Link>
        </Button>
      )}
      {result?.kind === 'unauthenticated' && (
        <Button asChild size="touch" variant="outline">
          <Link href="/login" prefetch={false}>
            {t.loginLink}
          </Link>
        </Button>
      )}
    </form>
  );
}
