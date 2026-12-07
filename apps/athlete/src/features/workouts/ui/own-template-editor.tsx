'use client';

import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import { OwnTemplateExercisePicker } from './workout-exercise-picker';
import {
  draftFromSnapshot,
  blankSet,
  limits,
  targets,
  targetRules,
  setTypes,
  validateSet,
  templateContent,
  sameContent,
  moveRow,
  type LocalExercise,
  type LocalSet,
  type TemplateDraft,
  type SetFields,
} from '../lib/own-template-editor';
import { ownLibraryPath, ownLibraryHref, type OwnSnapshot } from '../lib/own-template';
import { writeOwnTemplate, type TemplateWriteResult } from '../api/write-own-template';

function SetEditor({
  set,
  index,
  onChange,
  disabled,
}: {
  set: LocalSet;
  index: number;
  onChange: (fields: SetFields) => void;
  disabled: boolean;
}) {
  const t = useTranslations('web.ownTemplates'),
    common = useTranslations('web.receivedTemplates');
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <legend className="font-medium">
        {common('set')} {index + 1}
      </legend>
      <label className="block text-sm">
        {t('setType')}
        <select
          className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-2"
          value={set.fields.setType}
          onChange={(e) =>
            onChange({ ...set.fields, setType: e.target.value as SetFields['setType'] })
          }
        >
          {setTypes.map((type) => (
            <option key={type} value={type}>
              {common(type)}
            </option>
          ))}
        </select>
      </label>
      <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
        {targets.map((field) => (
          <label className="min-w-0 text-sm" key={field}>
            {common(field)}
            <input
              className="mt-1 min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-2"
              inputMode={targetRules[field][2] ? 'decimal' : 'numeric'}
              value={set.fields[field]}
              onChange={(e) => onChange({ ...set.fields, [field]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <label className="block text-sm">
        {t('notes')}
        <textarea
          className="mt-1 w-full rounded-md border border-input bg-background p-2"
          rows={2}
          maxLength={5000}
          value={set.fields.notes}
          onChange={(e) => onChange({ ...set.fields, notes: e.target.value })}
        />
      </label>
      {!validateSet(set.fields) && (
        <p role="alert" className="text-sm text-destructive">
          {t('invalidSet')}
        </p>
      )}
    </fieldset>
  );
}
export function OwnTemplateEditor({
  actorId,
  initial,
  folderId,
}: {
  actorId: string;
  initial: OwnSnapshot | null;
  folderId: string | null;
}) {
  const t = useTranslations('web.ownTemplates'),
    common = useTranslations('web.receivedTemplates'),
    auth = useAuthFailure();
  const [base, setBase] = useState(initial),
    [draft, setDraft] = useState(() => draftFromSnapshot(initial));
  const [pending, setPending] = useState(false),
    [result, setResult] = useState<TemplateWriteResult | null>(null);
  const lock = useRef(false),
    leaving = useRef(false);
  const baseline = draftFromSnapshot(base);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const content = templateContent(draft),
    changed = !base || !sameContent(content, templateContent(baseline));
  const lost =
    result?.kind === 'unauthenticated' ||
    result?.kind === 'forbidden' ||
    result?.kind === 'not_found';
  const blocked =
    !!base?.template.archivedAt ||
    pending ||
    (!!result && result.kind !== 'saved' && result.kind !== 'invalid');
  const total = draft.exercises.reduce((n, ex) => n + ex.sets.length, 0);
  const back = base
    ? ownLibraryPath + '/' + base.template.id
    : ownLibraryHref({
        folderId,
        folderStatus: 'active',
        folderPage: 1,
        status: 'active',
        page: 1,
      });
  useEffect(() => {
    if (lost || (!dirty && !pending)) return;
    function guard(e: BeforeUnloadEvent) {
      if (!leaving.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    }
    function click(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)
        return;
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (
        !(a instanceof HTMLAnchorElement) ||
        a.target === '_blank' ||
        a.origin !== location.origin
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      if (window.confirm(t('leave'))) {
        leaving.current = true;
        location.assign(a.href);
      }
    }
    window.addEventListener('beforeunload', guard);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', guard);
      document.removeEventListener('click', click, true);
    };
  }, [dirty, pending, lost, t]);
  function update(next: TemplateDraft) {
    if (blocked || lock.current) return;
    setDraft(next);
    setResult(null);
  }
  function changeExercise(index: number, change: (ex: LocalExercise) => LocalExercise) {
    update({
      ...draft,
      exercises: draft.exercises.map((ex, i) => (i === index ? change(ex) : ex)),
    });
  }
  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || lock.current || !changed) return;
    if (!content) {
      setResult({ kind: 'invalid' });
      return;
    }
    if (base && !window.confirm(t('saveWarning'))) return;
    lock.current = true;
    setPending(true);
    setResult(null);
    const outcome = await writeOwnTemplate(draft, folderId, base);
    setResult(outcome);
    setPending(false);
    if (outcome.kind === 'unauthenticated') auth({ status: 401 });
    if (outcome.kind === 'saved') {
      setBase(outcome.snapshot);
      setDraft(draftFromSnapshot(outcome.snapshot));
      lock.current = false;
      if (!base) {
        leaving.current = true;
        location.replace(ownLibraryPath + '/' + outcome.snapshot.template.id + '/edit');
      }
    } else if (outcome.kind === 'invalid') lock.current = false;
  }
  const messages = {
    invalid: t('contentInvalid'),
    conflict: t('contentConflict'),
    uncertain: t('contentUncertain'),
    unauthenticated: common('forbidden'),
    forbidden: common('forbidden'),
    not_found: common('unavailable'),
    rate_limited: common('rateLimited'),
  };
  return (
    <main className="mx-auto max-w-4xl space-y-5 px-4 py-8 sm:px-6">
      <Button asChild variant="outline">
        <Link prefetch={false} href={back}>
          {t('back')}
        </Link>
      </Button>
      {lost ? (
        <p role="alert">{messages[result.kind]}</p>
      ) : (
        <>
          <h1 className="text-3xl font-semibold">{base ? t('editTemplate') : t('newTemplate')}</h1>
          <p className="text-sm text-muted-foreground">{dirty ? t('dirty') : t('clean')}</p>
          <form noValidate onSubmit={save} className="space-y-4">
            <fieldset
              disabled={blocked}
              className="min-w-0 space-y-3 rounded-xl border bg-card p-4"
            >
              <label className="block text-sm">
                {t('templateName')}
                <input
                  className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3"
                  maxLength={120}
                  value={draft.title}
                  onChange={(e) => update({ ...draft, title: e.target.value })}
                />
              </label>
              <label className="block text-sm">
                {t('notes')}
                <textarea
                  className="mt-1 w-full rounded-md border border-input bg-background p-2"
                  rows={3}
                  maxLength={5000}
                  value={draft.notes}
                  onChange={(e) => update({ ...draft, notes: e.target.value })}
                />
              </label>
            </fieldset>
            <OwnTemplateExercisePicker
              actorId={actorId}
              disabled={
                blocked || draft.exercises.length >= limits.exercises || total >= limits.sets
              }
              onAdd={(ex) => {
                if (draft.exercises.length < limits.exercises && total < limits.sets)
                  update({ ...draft, exercises: [...draft.exercises, ex] });
              }}
            />
            <h2 className="text-xl font-semibold">
              {t('exercises')} ({draft.exercises.length})
            </h2>
            <p className="text-sm text-muted-foreground">{t('limits')}</p>
            {draft.exercises.map((ex, index) => (
              <article key={ex.key} className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
                <h3 className="font-medium break-words">
                  {index + 1}. {ex.name}
                </h3>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={blocked || index === 0}
                    onClick={() =>
                      update({ ...draft, exercises: moveRow(draft.exercises, index, -1) })
                    }
                  >
                    {t('up')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={blocked || index === draft.exercises.length - 1}
                    onClick={() =>
                      update({ ...draft, exercises: moveRow(draft.exercises, index, 1) })
                    }
                  >
                    {t('down')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={blocked}
                    onClick={() => {
                      if (window.confirm(t('removeConfirm')))
                        update({
                          ...draft,
                          exercises: draft.exercises.filter((_, i) => i !== index),
                        });
                    }}
                  >
                    {t('removeExercise')}
                  </Button>
                </div>
                <label className="block text-sm">
                  {t('notes')}
                  <textarea
                    className="mt-1 w-full rounded-md border border-input bg-background p-2"
                    disabled={blocked}
                    rows={2}
                    maxLength={5000}
                    value={ex.notes}
                    onChange={(e) =>
                      changeExercise(index, (row) => ({ ...row, notes: e.target.value }))
                    }
                  />
                </label>
                {ex.sets.map((set, i) => (
                  <div key={set.key} className="min-w-0 space-y-2 rounded-lg border p-3">
                    <SetEditor
                      set={set}
                      index={i}
                      disabled={blocked}
                      onChange={(fields) =>
                        changeExercise(index, (row) => ({
                          ...row,
                          sets: row.sets.map((s, j) => (j === i ? { ...s, fields } : s)),
                        }))
                      }
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={blocked || i === 0}
                        onClick={() =>
                          changeExercise(index, (row) => ({
                            ...row,
                            sets: moveRow(row.sets, i, -1),
                          }))
                        }
                      >
                        {t('up')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={blocked || i === ex.sets.length - 1}
                        onClick={() =>
                          changeExercise(index, (row) => ({
                            ...row,
                            sets: moveRow(row.sets, i, 1),
                          }))
                        }
                      >
                        {t('down')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={
                          blocked ||
                          total >= limits.sets ||
                          ex.sets.length >= limits.setsPerExercise
                        }
                        onClick={() =>
                          changeExercise(index, (row) => ({
                            ...row,
                            sets: [
                              ...row.sets,
                              { key: crypto.randomUUID(), fields: { ...set.fields } },
                            ],
                          }))
                        }
                      >
                        {t('duplicateSet')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={blocked}
                        onClick={() => {
                          if (window.confirm(t('removeConfirm')))
                            changeExercise(index, (row) => ({
                              ...row,
                              sets: row.sets.filter((_, j) => j !== i),
                            }));
                        }}
                      >
                        {t('removeSet')}
                      </Button>
                    </div>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    blocked || total >= limits.sets || ex.sets.length >= limits.setsPerExercise
                  }
                  onClick={() =>
                    changeExercise(index, (row) => ({
                      ...row,
                      sets: [...row.sets, { key: crypto.randomUUID(), fields: blankSet() }],
                    }))
                  }
                >
                  {t('addSet')}
                </Button>
              </article>
            ))}
            <p className="text-sm text-muted-foreground">{t('draftHint')}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={blocked || !changed}>
                {pending ? t('saving') : t('save')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={blocked || !dirty}
                onClick={() => {
                  if (window.confirm(t('leave'))) {
                    setDraft(baseline);
                    setResult(null);
                  }
                }}
              >
                {t('discard')}
              </Button>
            </div>
          </form>
          {result?.kind === 'saved' && <p role="status">{t('saved')}</p>}
          {result && result.kind !== 'saved' && <p role="alert">{messages[result.kind]}</p>}
          {blocked && !pending && (
            <Button asChild variant="outline">
              <Link
                prefetch={false}
                href={base ? ownLibraryPath + '/' + base.template.id + '/edit' : back}
              >
                {t('reviewSaved')}
              </Link>
            </Button>
          )}
        </>
      )}
    </main>
  );
}
