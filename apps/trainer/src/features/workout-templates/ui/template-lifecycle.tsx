'use client';

import type { Locale } from '@ovranto/i18n';
import { Button, Input } from '@ovranto/ui-web';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { useRef, useState, type SubmitEvent } from 'react';
import { getTrainerCopy } from '@/shared/i18n/copy';
import type { TemplateSnapshot } from '@/shared/lib/template-editor';
import type { TemplateFolder } from '@/shared/lib/template-library';
import {
  writeTemplateLifecycle,
  type LifecycleIntent,
  type LifecycleResult,
} from '../lib/write-template-lifecycle';

export function TemplateLifecycle({
  snapshot,
  folders,
}: {
  snapshot: TemplateSnapshot;
  folders: TemplateFolder[];
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const [destination, setDestination] = useState(snapshot.summary.folderId ?? '');
  const [title, setTitle] = useState(
    (snapshot.summary.title + ' — ' + t.templateCopySuffix).slice(0, 120),
  );
  const [result, setResult] = useState<LifecycleResult | null>(null);
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const archived = snapshot.summary.archivedAt !== null;
  const blocked = archived || pending || (result !== null && result.kind !== 'invalid');
  const back = '/workspace/templates/' + snapshot.summary.id;
  const accessLost =
    result?.kind === 'unauthenticated' ||
    result?.kind === 'forbidden' ||
    result?.kind === 'not_found';
  const folderId = destination || null;
  const messages = {
    invalid: t.templateLifecycleInvalid,
    conflict: t.templateLifecycleConflict,
    uncertain: t.templateContentUncertain,
    rate_limited: t.templateFolderRateLimited,
    unauthenticated: t.signInRequired,
    forbidden: t.trainerAccessDenied,
    not_found: t.templateContentNotFound,
  };
  async function run(intent: LifecycleIntent) {
    if (blocked || lock.current) return;
    if (intent.kind === 'move' && !window.confirm(t.templateMoveWarning)) return;
    if (intent.kind === 'archive' && !window.confirm(t.templateArchiveWarning)) return;
    lock.current = true;
    setPending(true);
    setResult(null);
    const outcome = await writeTemplateLifecycle(snapshot, intent);
    setResult(outcome);
    setPending(false);
    if (outcome.kind === 'invalid') lock.current = false;
  }
  function clone(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void run({ kind: 'clone', folderId, title });
  }
  if (accessLost)
    return (
      <section className="space-y-3">
        <p role="alert">{messages[result.kind]}</p>
        <Button asChild variant="outline">
          <Link prefetch={false} href="/workspace/templates">
            {t.templateBack}
          </Link>
        </Button>
      </section>
    );
  return (
    <div className="space-y-5">
      <Button asChild variant="outline" size="touch">
        <Link prefetch={false} href={back}>
          {t.templateLifecycleBack}
        </Link>
      </Button>
      <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 className="break-words text-xl font-semibold">{snapshot.summary.title}</h2>
        {snapshot.summary.notes && (
          <p className="whitespace-pre-wrap break-words">{snapshot.summary.notes}</p>
        )}
        <p className="text-sm text-muted-foreground">
          {t.templateExerciseHeading}: {snapshot.draft.exercises.length} · {t.programExerciseSets}:{' '}
          {snapshot.draft.exercises.reduce((n, ex) => n + ex.sets.length, 0)}
        </p>
        <p className="text-sm">{archived ? t.templateReadOnly : t.templateShareHint}</p>
      </section>
      {!archived && (
        <>
          <section className="space-y-4 rounded-xl border border-border bg-card p-4">
            <label className="block text-sm font-medium">
              {t.templateDestination}
              <select
                className="mt-1 block min-h-11 w-full rounded-lg border border-input bg-background px-2"
                value={destination}
                disabled={blocked}
                onChange={(e) => {
                  setDestination(e.target.value);
                  setResult(null);
                }}
              >
                <option value="">{t.templateLifecycleNoFolders}</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              size="touch"
              disabled={blocked || folderId === snapshot.summary.folderId}
              onClick={() => void run({ kind: 'move', folderId })}
            >
              {t.templateMove}
            </Button>
            <form onSubmit={clone} className="space-y-3 border-t border-border pt-4">
              <p className="text-sm text-muted-foreground">{t.templateCloneHint}</p>
              <label className="block text-sm font-medium">
                {t.templateCloneName}
                <Input
                  className="mt-1"
                  value={title}
                  minLength={2}
                  maxLength={120}
                  required
                  disabled={blocked}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setResult(null);
                  }}
                />
              </label>
              <Button type="submit" size="touch" disabled={blocked || title.trim().length < 2}>
                {t.templateClone}
              </Button>
            </form>
          </section>
          <section className="space-y-3 rounded-xl border border-border bg-card p-4">
            <Button
              type="button"
              variant="outline"
              size="touch"
              disabled={blocked}
              onClick={() => void run({ kind: 'archive' })}
            >
              {t.templateArchive}
            </Button>
          </section>
        </>
      )}
      {pending && <p role="status">{t.templateSaving}</p>}
      {result?.kind === 'saved' && (
        <div className="space-y-3">
          <p role="status">{t.templateLifecycleSaved}</p>
          <Button asChild size="touch">
            <Link prefetch={false} href={'/workspace/templates/' + result.snapshot.summary.id}>
              {t.templateOpenResult}
            </Link>
          </Button>
        </div>
      )}
      {result && result.kind !== 'saved' && <p role="alert">{messages[result.kind]}</p>}
      {result && result.kind !== 'saved' && result.kind !== 'invalid' && (
        <Button size="touch" variant="outline" onClick={() => window.location.reload()}>
          {t.templateLifecycleReload}
        </Button>
      )}
    </div>
  );
}
