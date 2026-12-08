'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import type { ReceivedTemplate } from '../lib/received-template';
import { canApplyOwn, ownLibraryHref, type OwnSnapshot } from '../lib/own-template';
import {
  applicationStorageKey,
  prepareApplicationKey,
  applyReceivedTemplate,
  applyOwnTemplate,
  ownApplicationStorageKey,
  type ApplyResult,
} from '../api/apply-received-template';
import { workoutQueryKeys } from '../lib/workout-query-keys';

const targets = [
  'plannedReps',
  'plannedWeightKg',
  'plannedDurationSeconds',
  'plannedDistanceMeters',
  'restSeconds',
  'targetRpe',
  'targetRir',
] as const;

export function ReceivedTemplateReview({
  actorId,
  content,
}: {
  actorId: string;
  content: ReceivedTemplate;
}) {
  return <TemplateReview actorId={actorId} source={{ kind: 'received', content }} />;
}
export function OwnTemplateReview({
  actorId,
  snapshot,
}: {
  actorId: string;
  snapshot: OwnSnapshot;
}) {
  return <TemplateReview actorId={actorId} source={{ kind: 'own', snapshot }} />;
}
type ReviewSource =
  { kind: 'received'; content: ReceivedTemplate } | { kind: 'own'; snapshot: OwnSnapshot };
function TemplateReview({ actorId, source }: { actorId: string; source: ReviewSource }) {
  const content = source.kind === 'received' ? source.content : source.snapshot.template;
  const own = useTranslations('web.ownTemplates');
  const available = source.kind === 'received' || canApplyOwn(source.snapshot);
  const backHref =
    source.kind === 'received'
      ? '/workouts/templates'
      : ownLibraryHref({
          folderId: source.snapshot.template.folderId,
          folderStatus: 'active',
          folderPage: 1,
          status: source.snapshot.template.archivedAt ? 'archived' : 'active',
          page: 1,
        });
  const t = useTranslations('web.receivedTemplates');
  const queryClient = useQueryClient(),
    onAuthFailure = useAuthFailure();
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ApplyResult | { kind: 'storage' } | null>(null);
  const lost =
    result?.kind === 'unauthenticated' ||
    result?.kind === 'forbidden' ||
    result?.kind === 'not_found';
  const retry =
    result?.kind === 'uncertain' || result?.kind === 'rate_limited' || result?.kind === 'storage';
  const storageKey =
    source.kind === 'received'
      ? applicationStorageKey(actorId, source.content.shareId, source.content.revision)
      : ownApplicationStorageKey(actorId, source.snapshot.template.id, source.snapshot.revision);
  async function apply() {
    if (
      !available ||
      lock.current ||
      pending ||
      (result && !retry) ||
      !window.confirm(t('confirm'))
    )
      return;
    lock.current = true;
    setPending(true);
    setResult(null);
    let key: string;
    try {
      key = prepareApplicationKey(window.sessionStorage, storageKey);
    } catch {
      setResult({ kind: 'storage' });
      setPending(false);
      lock.current = false;
      return;
    }
    const outcome =
      source.kind === 'received'
        ? await applyReceivedTemplate(actorId, source.content.shareId, source.content.revision, key)
        : await applyOwnTemplate(
            actorId,
            source.snapshot.template.id,
            source.snapshot.revision,
            key,
          );
    if (outcome.kind === 'saved') {
      // Do not remove a different pending intent. Failure to clear the key is
      // safe: a later request will recover the same workout.
      try {
        if (window.sessionStorage.getItem(storageKey) === key)
          window.sessionStorage.removeItem(storageKey);
      } catch {
        /* retained */
      }
      void queryClient.invalidateQueries({ queryKey: workoutQueryKeys.all, refetchType: 'none' });
    }
    if (outcome.kind === 'unauthenticated') onAuthFailure({ status: 401 });
    setResult(outcome);
    setPending(false);
    lock.current = false;
  }
  const messages = {
    invalid: 'invalid',
    unauthenticated: 'forbidden',
    forbidden: 'forbidden',
    not_found: 'unavailable',
    conflict: 'conflict',
    rate_limited: 'rateLimited',
    uncertain: 'uncertain',
    storage: 'storageUnavailable',
  } as const;
  return (
    <main className="mx-auto max-w-4xl space-y-5 px-4 py-8 sm:px-6">
      <Button asChild variant="outline">
        <Link prefetch={false} href={backHref}>
          {source.kind === 'own' ? own('back') : t('backToTemplates')}
        </Link>
      </Button>
      {!lost && (
        <>
          {source.kind === 'own' && !source.snapshot.template.archivedAt && (
            <Button asChild variant="outline">
              <Link
                prefetch={false}
                href={'/workouts/my-templates/' + source.snapshot.template.id + '/edit'}
              >
                {own('editTemplate')}
              </Link>
            </Button>
          )}
          {source.kind === 'own' && !source.snapshot.template.archivedAt && (
            <Button asChild variant="outline">
              <Link
                prefetch={false}
                href={'/workouts/my-templates/' + source.snapshot.template.id + '/manage'}
              >
                {own('manage')}
              </Link>
            </Button>
          )}
          <header className="space-y-3">
            <h1 className="break-words text-3xl font-semibold">{content.title}</h1>
            {content.notes && (
              <p className="whitespace-pre-wrap break-words text-muted-foreground">
                {content.notes}
              </p>
            )}
          </header>
          <ol className="space-y-3">
            {content.exercises.map((ex) => (
              <li key={ex.id} className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
                <h2 className="break-words text-xl font-medium">{ex.exerciseNameSnapshot}</h2>
                {ex.notes && <p className="whitespace-pre-wrap break-words text-sm">{ex.notes}</p>}
                <ol className="space-y-2">
                  {ex.sets.map((set) => (
                    <li key={set.id} className="min-w-0 rounded-lg border p-3">
                      <p className="font-medium">
                        {t('set')} {set.setNumber} · {t(set.setType)}
                      </p>
                      <dl className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                        {targets
                          .filter((field) => set[field] !== null)
                          .map((field) => (
                            <div key={field} className="min-w-0">
                              <dt className="text-muted-foreground">{t(field)}</dt>
                              <dd className="break-all">{set[field]}</dd>
                            </div>
                          ))}
                      </dl>
                      {set.notes && (
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm">{set.notes}</p>
                      )}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
          {!available ? (
            <p className="text-sm text-muted-foreground">
              {own(
                source.kind === 'own' && source.snapshot.template.archivedAt
                  ? 'readOnly'
                  : 'incomplete',
              )}
            </p>
          ) : (
            <section className="space-y-3 rounded-xl border bg-card p-4">
              <p className="text-sm text-muted-foreground">{t('applyHint')}</p>
              <Button
                type="button"
                disabled={pending || (!!result && !retry)}
                onClick={() => void apply()}
              >
                {pending ? t('pending') : retry ? t('retry') : t('apply')}
              </Button>
            </section>
          )}
        </>
      )}
      {result?.kind === 'saved' && (
        <div className="space-y-3">
          <p role="status">{t('created')}</p>
          <Button asChild>
            <Link prefetch={false} href={'/workouts/' + result.id}>
              {t('openWorkout')}
            </Link>
          </Button>
        </div>
      )}
      {result && result.kind !== 'saved' && <p role="alert">{t(messages[result.kind])}</p>}
      {result && result.kind !== 'saved' && (
        <Button asChild variant="outline">
          <Link prefetch={false} href="/workouts">
            {t('back')}
          </Link>
        </Button>
      )}
    </main>
  );
}
