'use client';

import type { Locale } from '@ovranto/i18n';
import { Button, Input } from '@ovranto/ui-web';
import { useLocale } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { searchTrainerExercises } from '@/shared/api/search-trainer-exercises';
import {
  fieldsForSet,
  setNumberFields,
  setNumberRules,
  setTypes,
  validateSet,
  type SetFields,
} from '@/shared/lib/program-draft-set';
import {
  emptyTemplate,
  templateContent,
  sameTemplateContent,
  templateLimits,
  type LocalExercise,
  type LocalSet,
  type TemplateDraft,
  type TemplateSnapshot,
} from '@/shared/lib/template-editor';
import { writeTemplateContent, type TemplateSaveResult } from '../lib/write-template-content';

type SearchResult =
  | { kind: 'loading' | 'error' }
  | {
      kind: 'ready';
      items: Awaited<ReturnType<typeof searchTrainerExercises>>['items'];
      pages: number;
      page: number;
      term: string;
    };

function move<T>(rows: T[], index: number, delta: number): T[] {
  const to = index + delta;
  if (to < 0 || to >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

function TemplateSetFields({
  set,
  index,
  disabled,
  onChange,
}: {
  set: LocalSet;
  index: number;
  disabled: boolean;
  onChange: (fields: SetFields) => void;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const labels = {
    plannedReps: t.programSetReps,
    plannedWeightKg: t.programSetWeight,
    plannedDurationSeconds: t.programSetDuration,
    plannedDistanceMeters: t.programSetDistance,
    restSeconds: t.programSetRest,
    targetRpe: 'RPE',
    targetRir: 'RIR',
  };
  const types = {
    WARMUP: t.programSetWarmup,
    WORKING: t.programSetWorking,
    DROP_SET: t.programSetDrop,
    AMRAP: 'AMRAP',
  };
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <legend className="font-medium">
        {t.programSetSingle} {index + 1}
      </legend>
      <label className="block text-sm">
        {t.programSetType}
        <select
          className="mt-1 block min-h-11 w-full rounded-lg border border-input bg-background px-2"
          value={set.fields.setType}
          onChange={(e) =>
            onChange({ ...set.fields, setType: e.target.value as SetFields['setType'] })
          }
        >
          {setTypes.map((type) => (
            <option key={type} value={type}>
              {types[type]}
            </option>
          ))}
        </select>
      </label>
      <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
        {setNumberFields.map((field) => (
          <label key={field} className="min-w-0 text-sm">
            {labels[field]}
            <Input
              className="mt-1 min-w-0"
              inputMode={setNumberRules[field][2] ? 'decimal' : 'numeric'}
              value={set.fields[field]}
              onChange={(e) => onChange({ ...set.fields, [field]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <label className="block text-sm">
        {t.programSetNotes}
        <textarea
          className="mt-1 block w-full rounded-lg border border-input bg-background p-2"
          rows={2}
          maxLength={5000}
          value={set.fields.notes}
          onChange={(e) => onChange({ ...set.fields, notes: e.target.value })}
        />
      </label>
      {!validateSet(set.fields) && (
        <p role="alert" className="text-sm text-destructive">
          {t.programSetInvalid}
        </p>
      )}
    </fieldset>
  );
}

export function TemplateEditor({
  trainerId,
  initial,
  folderId,
  backHref,
}: {
  trainerId: string;
  initial: TemplateSnapshot | null;
  folderId: string | null;
  backHref: string;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const [base, setBase] = useState(initial);
  const [draft, setDraft] = useState(() => initial?.draft ?? emptyTemplate());
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<TemplateSaveResult | null>(null);
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState<SearchResult | null>(null);
  const controller = useRef<AbortController | null>(null);
  const lock = useRef(false),
    leaving = useRef(false);
  const archived = base?.summary.archivedAt != null;
  const accessLost =
    result?.kind === 'unauthenticated' ||
    result?.kind === 'forbidden' ||
    result?.kind === 'not_found';
  const blocked =
    archived ||
    pending ||
    (result !== null && result.kind !== 'saved' && result.kind !== 'invalid');
  const baseline = base?.draft ?? emptyTemplate();
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const content = templateContent(draft);
  const changed = !base || !sameTemplateContent(content, templateContent(baseline));
  const total = draft.exercises.reduce((sum, ex) => sum + ex.sets.length, 0);
  const detailHref = base ? '/workspace/templates/' + base.summary.id : backHref;
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (accessLost || (!dirty && !pending)) return;
    const unload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const linkClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target === '_blank' ||
        link.origin !== window.location.origin
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (window.confirm(t.programDayLeave)) {
        leaving.current = true;
        window.location.assign(link.href);
      }
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', linkClick, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', linkClick, true);
    };
  }, [accessLost, dirty, pending, t.programDayLeave]);
  function update(next: TemplateDraft) {
    if (blocked || lock.current) return;
    setDraft(next);
    setResult(null);
  }
  function changeExercise(index: number, change: (exercise: LocalExercise) => LocalExercise) {
    update({
      ...draft,
      exercises: draft.exercises.map((exercise, i) => (i === index ? change(exercise) : exercise)),
    });
  }
  async function find(page = 1, query = term.trim()) {
    if (blocked || !query || query.length > 120) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setSearch({ kind: 'loading' });
    try {
      const data = await searchTrainerExercises(query, page, trainerId, request.signal);
      if (!request.signal.aborted) setSearch({ kind: 'ready', ...data, page, term: query });
    } catch {
      if (!request.signal.aborted) setSearch({ kind: 'error' });
    }
  }
  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || blocked || !changed) return;
    if (!content) {
      setResult({ kind: 'invalid' });
      return;
    }
    if (base && !window.confirm(t.templateShareWarning)) return;
    lock.current = true;
    setPending(true);
    setResult(null);
    controller.current?.abort();
    setSearch(null);
    const outcome = await writeTemplateContent(draft, folderId, base);
    setResult(outcome);
    setPending(false);
    if (outcome.kind === 'saved') {
      setBase(outcome.snapshot);
      setDraft(outcome.snapshot.draft);
      if (!base) {
        leaving.current = true;
        window.location.replace('/workspace/templates/' + outcome.snapshot.summary.id);
        return;
      }
      lock.current = false;
    } else if (outcome.kind === 'invalid') lock.current = false;
  }
  const feedback = {
    invalid: t.templateContentInvalid,
    conflict: t.templateContentConflict,
    unauthenticated: t.signInRequired,
    forbidden: t.trainerAccessDenied,
    not_found: t.templateContentNotFound,
    rate_limited: t.templateFolderRateLimited,
    uncertain: t.templateContentUncertain,
  };
  if (accessLost)
    return (
      <section className="space-y-3">
        <p role="alert">{feedback[result.kind]}</p>
        <Button asChild variant="outline" size="touch">
          <Link prefetch={false} href={backHref}>
            {t.templateBack}
          </Link>
        </Button>
      </section>
    );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="outline" size="touch">
          <Link prefetch={false} href={backHref}>
            {t.templateBack}
          </Link>
        </Button>
        <p className="text-sm text-muted-foreground">
          {archived ? t.templateReadOnly : dirty ? t.templateDirty : t.templateClean}
        </p>
      </div>
      <form onSubmit={save} noValidate className="space-y-5">
        <fieldset
          disabled={blocked}
          className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4"
        >
          <label className="block text-sm font-medium">
            {t.templateName}
            <Input
              className="mt-1"
              value={draft.title}
              maxLength={120}
              onChange={(e) => update({ ...draft, title: e.target.value })}
            />
          </label>
          <label className="block text-sm font-medium">
            {t.templateNotes}
            <textarea
              className="mt-1 block w-full rounded-lg border border-input bg-background p-3"
              rows={3}
              maxLength={5000}
              value={draft.notes}
              onChange={(e) => update({ ...draft, notes: e.target.value })}
            />
          </label>
        </fieldset>
        {!archived && (
          <section className="space-y-3 rounded-xl border border-border bg-card p-4">
            <label className="block text-sm font-medium">
              {t.programExerciseSearch}
              <Input
                className="mt-1"
                maxLength={120}
                value={term}
                disabled={blocked}
                onChange={(e) => {
                  controller.current?.abort();
                  setSearch(null);
                  setTerm(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void find();
                  }
                }}
              />
            </label>
            <Button
              size="touch"
              type="button"
              disabled={blocked || !term.trim()}
              onClick={() => void find()}
            >
              {t.programExerciseSearchAction}
            </Button>
            {search?.kind === 'loading' && <p role="status">{t.programExerciseSearching}</p>}
            {search?.kind === 'error' && <p role="alert">{t.programExerciseSearchError}</p>}
            {search?.kind === 'ready' && (
              <div className="space-y-2">
                {search.items.length === 0 ? (
                  <p>{t.programExerciseNoMatches}</p>
                ) : (
                  <ul aria-label={t.programExerciseResults} className="space-y-2">
                    {search.items.map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2"
                      >
                        <span className="min-w-0 break-words">{item.name}</span>
                        <Button
                          type="button"
                          size="touch"
                          variant="outline"
                          disabled={blocked || draft.exercises.length >= templateLimits.exercises}
                          onClick={() =>
                            update({
                              ...draft,
                              exercises: [
                                ...draft.exercises,
                                {
                                  key: crypto.randomUUID(),
                                  exerciseId: item.id,
                                  name: item.name,
                                  notes: '',
                                  sets: [],
                                },
                              ],
                            })
                          }
                        >
                          {t.programExerciseAdd}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={blocked || search.page <= 1}
                    onClick={() => void find(search.page - 1, search.term)}
                  >
                    {t.previousPage}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={blocked || search.page >= search.pages}
                    onClick={() => void find(search.page + 1, search.term)}
                  >
                    {t.nextPage}
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}
        <section aria-label={t.templateExerciseHeading} className="space-y-4">
          <h2 className="text-xl font-semibold">
            {t.templateExerciseHeading} ({draft.exercises.length})
          </h2>
          <p className="text-sm text-muted-foreground">
            {t.templateLimits} · {t.programExerciseSets}: {total}
          </p>
          {!draft.exercises.length && <p>{t.templateExerciseEmpty}</p>}
          {draft.exercises.map((exercise, index) => (
            <article
              key={exercise.key}
              className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4"
            >
              <h3 className="font-semibold break-words">
                {index + 1}. {exercise.name}
              </h3>
              {!archived && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="touch"
                    variant="outline"
                    disabled={blocked || index === 0}
                    onClick={() =>
                      update({ ...draft, exercises: move(draft.exercises, index, -1) })
                    }
                  >
                    {t.programExerciseMoveUp}
                  </Button>
                  <Button
                    type="button"
                    size="touch"
                    variant="outline"
                    disabled={blocked || index === draft.exercises.length - 1}
                    onClick={() => update({ ...draft, exercises: move(draft.exercises, index, 1) })}
                  >
                    {t.programExerciseMoveDown}
                  </Button>
                  <Button
                    type="button"
                    size="touch"
                    variant="outline"
                    disabled={blocked}
                    onClick={() => {
                      if (window.confirm(t.programExerciseConfirmDelete))
                        update({
                          ...draft,
                          exercises: draft.exercises.filter((_, i) => i !== index),
                        });
                    }}
                  >
                    {t.programExerciseRemove}
                  </Button>
                </div>
              )}
              <label className="block text-sm">
                {t.programExerciseNotes}
                <textarea
                  className="mt-1 block w-full rounded-lg border border-input bg-background p-2"
                  rows={2}
                  disabled={blocked}
                  maxLength={5000}
                  value={exercise.notes}
                  onChange={(e) =>
                    changeExercise(index, (ex) => ({ ...ex, notes: e.target.value }))
                  }
                />
              </label>
              <div className="space-y-3">
                {exercise.sets.map((set, setIndex) => (
                  <div
                    className="min-w-0 space-y-2 rounded-lg border border-border p-3"
                    key={set.key}
                  >
                    <TemplateSetFields
                      set={set}
                      index={setIndex}
                      disabled={blocked}
                      onChange={(fields) =>
                        changeExercise(index, (ex) => ({
                          ...ex,
                          sets: ex.sets.map((row, i) =>
                            i === setIndex ? { ...row, fields } : row,
                          ),
                        }))
                      }
                    />
                    {!archived && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={blocked || setIndex === 0}
                          onClick={() =>
                            changeExercise(index, (ex) => ({
                              ...ex,
                              sets: move(ex.sets, setIndex, -1),
                            }))
                          }
                        >
                          {t.programExerciseMoveUp}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={blocked || setIndex === exercise.sets.length - 1}
                          onClick={() =>
                            changeExercise(index, (ex) => ({
                              ...ex,
                              sets: move(ex.sets, setIndex, 1),
                            }))
                          }
                        >
                          {t.programExerciseMoveDown}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={
                            blocked ||
                            total >= templateLimits.sets ||
                            exercise.sets.length >= templateLimits.setsPerExercise
                          }
                          onClick={() =>
                            changeExercise(index, (ex) => ({
                              ...ex,
                              sets: [
                                ...ex.sets,
                                { key: crypto.randomUUID(), fields: { ...set.fields } },
                              ],
                            }))
                          }
                        >
                          {t.programSetDuplicate}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={blocked}
                          onClick={() => {
                            if (window.confirm(t.programSetConfirmDelete))
                              changeExercise(index, (ex) => ({
                                ...ex,
                                sets: ex.sets.filter((_, i) => i !== setIndex),
                              }));
                          }}
                        >
                          {t.programSetRemove}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {!exercise.sets.length && (
                <p className="text-sm text-muted-foreground">{t.programSetEmpty}</p>
              )}
              {!archived && (
                <Button
                  type="button"
                  size="touch"
                  variant="outline"
                  disabled={
                    blocked ||
                    total >= templateLimits.sets ||
                    exercise.sets.length >= templateLimits.setsPerExercise
                  }
                  onClick={() =>
                    changeExercise(index, (ex) => ({
                      ...ex,
                      sets: [...ex.sets, { key: crypto.randomUUID(), fields: fieldsForSet() }],
                    }))
                  }
                >
                  {t.programSetAdd}
                </Button>
              )}
            </article>
          ))}
        </section>
        {!archived && (
          <div className="space-y-3 rounded-xl border border-border bg-card p-4">
            <p className="text-sm text-muted-foreground">{t.templateIncomplete}</p>
            {base && <p className="text-sm text-muted-foreground">{t.templateShareHint}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="touch" disabled={blocked || !changed}>
                {pending ? t.templateSaving : t.templateSaveContent}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="touch"
                disabled={blocked || !dirty}
                onClick={() => {
                  if (window.confirm(t.programDayLeave)) {
                    setDraft(baseline);
                    setResult(null);
                  }
                }}
              >
                {t.templateDiscard}
              </Button>
            </div>
          </div>
        )}
      </form>
      {result?.kind === 'saved' && <p role="status">{t.templateContentSaved}</p>}
      {result && result.kind !== 'saved' && (
        <p role="alert" className="text-sm text-destructive">
          {feedback[result.kind]}
        </p>
      )}
      {result && result.kind !== 'saved' && result.kind !== 'invalid' && (
        <Button asChild size="touch" variant="outline">
          <Link
            prefetch={false}
            href={detailHref}
            onClick={(event) => {
              event.preventDefault();
              if (window.confirm(t.programDayLeave)) {
                leaving.current = true;
                window.location.assign(detailHref);
              }
            }}
          >
            {t.templateReview}
          </Link>
        </Button>
      )}
    </div>
  );
}
