'use client';

import type { Locale } from '@ovranto/i18n';
import { Button, Input } from '@ovranto/ui-web';
import { useLocale } from 'next-intl';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { getTrainerCopy } from '@/shared/i18n/copy';
import {
  settingsFields,
  type DraftSettingsSnapshot,
  type SettingsFields,
} from '@/shared/lib/program-draft-settings';
import {
  hasSettingsChanges,
  validateDraftSettings,
  writeTrainerDraftSettings,
  type SettingsWriteResult,
} from '../lib/write-trainer-draft-settings';

export function TrainerDraftSettingsForm({ initial }: { initial: DraftSettingsSnapshot }) {
  const t = getTrainerCopy(useLocale() as Locale);
  const [fields, setFields] = useState(() => settingsFields(initial));
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SettingsWriteResult | null>(null);
  const attempt = useRef(false);
  const leaving = useRef(false);
  const dirty = hasSettingsChanges(initial, fields);
  const { errors, durationConflict, changes } = validateDraftSettings(fields, initial);
  const accessLost = result?.kind === 'unauthenticated' || result?.kind === 'unavailable';
  const needsReview = result?.kind === 'uncertain' || result?.kind === 'conflict';
  const blocked = pending || accessLost || needsReview || result?.kind === 'saved';
  const detailHref = '/workspace/programs/' + initial.programId;

  useEffect(() => {
    if (accessLost || result?.kind === 'saved' || (!dirty && !pending)) return;
    function unload(event: BeforeUnloadEvent) {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = '';
    }
    function navigate(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest('a[href]');
      if (
        !(link instanceof HTMLAnchorElement) ||
        (link.target && link.target !== '_self') ||
        link.hasAttribute('download') ||
        link.getAttribute('href')?.startsWith('#')
      )
        return;
      event.preventDefault();
      if (!window.confirm(t.programDayLeave)) return;
      leaving.current = true;
      window.location.assign(link.href);
    }
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', navigate, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', navigate, true);
    };
  }, [dirty, pending, accessLost, result?.kind, t.programDayLeave]);

  function change(field: keyof SettingsFields, value: string) {
    if (attempt.current || blocked) return;
    setFields((current) => ({ ...current, [field]: value }));
    setResult(null);
  }

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attempt.current || blocked || !dirty) return;
    setSubmitted(true);
    if (Object.keys(errors).length || durationConflict || !Object.keys(changes).length) return;
    attempt.current = true;
    setPending(true);
    setResult(null);
    let outcome: SettingsWriteResult;
    try {
      outcome = await writeTrainerDraftSettings(initial, fields);
    } catch {
      outcome = { kind: 'uncertain' };
    }
    setResult(outcome);
    setPending(false);
    if (outcome.kind === 'invalid' || outcome.kind === 'rate_limited') attempt.current = false;
  }

  const feedback = {
    invalid: t.programSettingsRejected,
    conflict: t.programSettingsReview,
    uncertain: t.programSettingsUncertain,
    rate_limited: t.programDraftRateLimited,
    unauthenticated: t.programAssignUnauthenticated,
    unavailable: t.programDayUnavailable,
  };
  const labels = {
    title: t.programDraftName,
    description: t.programDraftDescription,
    durationWeeks: t.programDraftWeeks,
  };
  const messages = {
    title: t.programDraftNameError,
    description: t.programDraftDescriptionError,
    durationWeeks: t.programDraftWeeksError,
  };
  return (
    <form
      method="post"
      noValidate
      onSubmit={save}
      className="space-y-5 rounded-xl border border-border bg-card p-5 sm:p-7"
    >
      {!accessLost && (
        <fieldset disabled={blocked} className="space-y-4">
          {(['title', 'description', 'durationWeeks'] as const).map((field) => {
            const id = 'draft-settings-' + field;
            const invalid =
              submitted && (errors[field] || (field === 'durationWeeks' && durationConflict));
            const props = {
              id,
              name: field,
              value: fields[field],
              'aria-invalid': invalid || undefined,
              'aria-describedby': invalid
                ? id + '-error'
                : field === 'durationWeeks'
                  ? id + '-hint'
                  : undefined,
            };
            return (
              <div key={field} className="space-y-2">
                <label htmlFor={id} className="text-sm font-medium">
                  {labels[field]}
                </label>
                {field === 'description' ? (
                  <textarea
                    {...props}
                    rows={4}
                    maxLength={5000}
                    onChange={(event) => change(field, event.target.value)}
                    className="block w-full rounded-lg border border-input bg-background p-3"
                  />
                ) : (
                  <Input
                    {...props}
                    required={field === 'title'}
                    maxLength={field === 'title' ? 120 : undefined}
                    inputMode={field === 'durationWeeks' ? 'numeric' : undefined}
                    onChange={(event) => change(field, event.target.value)}
                  />
                )}
                {invalid ? (
                  <p id={id + '-error'} role="alert" className="text-sm text-destructive">
                    {field === 'durationWeeks' && durationConflict
                      ? t.programSettingsMinimum + ' ' + initial.lastWorkoutWeek + '.'
                      : messages[field]}
                  </p>
                ) : (
                  field === 'durationWeeks' && (
                    <p id={id + '-hint'} className="text-sm text-muted-foreground">
                      {t.programDraftWeeksLimit}{' '}
                      {initial.lastWorkoutWeek > 0 &&
                        t.programSettingsMinimum + ' ' + initial.lastWorkoutWeek + '.'}
                    </p>
                  )
                )}
              </div>
            );
          })}
          <Button
            type="submit"
            size="touch"
            disabled={blocked || !dirty || !Object.keys(changes).length}
          >
            {pending ? t.programDraftSaving : t.programSettingsSave}
          </Button>
        </fieldset>
      )}
      <p role="status" className="text-sm empty:hidden">
        {pending
          ? t.programDraftSaving
          : result?.kind === 'saved'
            ? t.programSettingsSaved
            : dirty && !accessLost
              ? t.programDayDirty
              : null}
      </p>
      {result && result.kind !== 'saved' && (
        <p role="alert" className="text-sm text-destructive">
          {feedback[result.kind]}
        </p>
      )}
      {needsReview && (
        <Button
          type="button"
          size="touch"
          variant="outline"
          onClick={() => {
            if (!window.confirm(t.programDayLeave)) return;
            leaving.current = true;
            window.location.reload();
          }}
        >
          {t.programSettingsReload}
        </Button>
      )}
      {result?.kind === 'saved' && (
        <Button asChild size="touch" variant="outline">
          <a href={detailHref}>{t.programDraftOpen}</a>
        </Button>
      )}
      {accessLost && (
        <Button asChild size="touch" variant="outline">
          <a href={result?.kind === 'unauthenticated' ? '/login' : '/workspace/programs'}>
            {result?.kind === 'unauthenticated' ? t.loginLink : t.programLibraryBack}
          </a>
        </Button>
      )}
    </form>
  );
}
