'use client';

import { Button } from '@ovranto/ui-web';
import { useEffect, useRef, useState } from 'react';
import type { getTrainerCopy } from '@/shared/i18n/copy';
import { programAssignmentHref } from '@/shared/lib/program-assignment-path';
import {
  writeProgramLifecycle,
  type LifecycleIntent,
  type LifecycleResult,
} from '../lib/write-program-lifecycle';

export function TrainerProgramLifecycle({
  intent,
  t,
}: {
  intent: LifecycleIntent;
  t: ReturnType<typeof getTrainerCopy>;
}) {
  const attempted = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<LifecycleResult | null>(null);
  const actionButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const resultMessage = useRef<HTMLParagraphElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (result) resultMessage.current?.focus();
    else if (confirming) cancelButton.current?.focus();
    else if (restoreFocus.current) actionButton.current?.focus();
  }, [confirming, result]);
  const publish = intent.kind === 'publish';
  const detail = '/workspace/programs/' + encodeURIComponent(intent.programId);
  const action = publish ? t.programPublishAction : t.programNextDraftAction;
  const messages = {
    invalid: t.programLifecycleInvalid,
    conflict: t.programLifecycleConflict,
    uncertain: t.programLifecycleUncertain,
    rate_limited: t.programDraftRateLimited,
    unauthenticated: t.programAssignUnauthenticated,
    unavailable: t.programDayUnavailable,
  };
  async function submit() {
    if (attempted.current || !confirming) return;
    attempted.current = true;
    setPending(true);
    try {
      setResult(await writeProgramLifecycle(intent));
    } catch {
      setResult({ kind: 'uncertain' });
    }
    setPending(false);
    setConfirming(false);
  }
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      {!result && !confirming && (
        <Button type="button" size="touch" ref={actionButton} onClick={() => setConfirming(true)}>
          {action}
        </Button>
      )}
      {confirming && (
        <div className="space-y-3">
          <p>
            {publish
              ? t.programPublishConfirm +
                ' ' +
                t.clientAssignmentVersion +
                ' ' +
                intent.version +
                '.'
              : t.programNextDraftConfirm}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="touch" disabled={pending} onClick={submit}>
              {t.programLifecycleConfirm}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="touch"
              disabled={pending}
              ref={cancelButton}
              onClick={() => {
                restoreFocus.current = true;
                setConfirming(false);
              }}
            >
              {t.programExerciseCancelNotes}
            </Button>
          </div>
        </div>
      )}
      {pending && <p role="status">{t.programDraftSaving}</p>}
      {result?.kind === 'saved' && (
        <p ref={resultMessage} tabIndex={-1} role="status">
          {publish ? t.programPublishSaved : t.programNextDraftSaved}
        </p>
      )}
      {result && result.kind !== 'saved' && (
        <p ref={resultMessage} tabIndex={-1} role="alert">
          {messages[result.kind]} {t.programLifecycleNoRetry}
        </p>
      )}
      {result && (
        <div className="flex flex-wrap gap-2">
          {publish && result.kind === 'saved' && (
            <Button asChild size="touch">
              <a href={programAssignmentHref(intent.programId, result.versionId)}>
                {t.programAssignChooseClient}
              </a>
            </Button>
          )}
          <Button asChild variant="outline" size="touch">
            <a
              href={
                result.kind === 'unauthenticated'
                  ? '/login'
                  : result.kind === 'unavailable'
                    ? '/workspace/programs'
                    : publish && result.kind === 'conflict'
                      ? detail + '/preview'
                      : detail
              }
            >
              {result.kind === 'unauthenticated'
                ? t.loginLink
                : result.kind === 'unavailable'
                  ? t.programLibraryBack
                  : t.programLifecycleReview}
            </a>
          </Button>
        </div>
      )}
    </div>
  );
}
