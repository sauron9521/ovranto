'use client';

import type { Locale } from '@ovranto/i18n';
import { Button, Input } from '@ovranto/ui-web';
import { useLocale } from 'next-intl';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';

import { getTrainerCopy } from '@/shared/i18n/copy';
import type { DraftDay } from '@/shared/lib/program-draft-schedule';

import { searchTrainerExercises } from '../lib/search-trainer-exercises';
import { moveSelection, moveToIndex } from '../lib/draft-order';
import { useDraftReorder } from './use-draft-reorder';
import type { DraftExerciseWrite } from '../lib/write-trainer-draft-exercise';

import { TrainerDraftSets, type SetEditor } from './trainer-draft-sets';
import type { DraftSetWrite } from '../lib/write-trainer-draft-set';

type Search = { term: string; page: number; revision: number };
type Results =
  | { kind: 'loading' | 'error' }
  | ({ kind: 'ready' } & Awaited<ReturnType<typeof searchTrainerExercises>>);

export type ExerciseNotes = { id: string; value: string };

export function TrainerDraftExercises({
  day,
  trainerId,
  blocked,
  structureBlocked,
  editing,
  notesDirty,
  onEdit,
  onWrite,
  setEditor,
  onEditSet,
  onWriteSet,
}: {
  day: DraftDay;
  trainerId: string;
  blocked: boolean;
  structureBlocked: boolean;
  editing: ExerciseNotes | null;
  notesDirty: boolean;
  onEdit: (notes: ExerciseNotes | null) => void;
  onWrite: (write: DraftExerciseWrite) => void;
  setEditor: SetEditor | null;
  onEditSet: (next: SetEditor | null) => void;
  onWriteSet: (write: DraftSetWrite) => void;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const [focusedId, setFocusedId] = useState<string | null>(() => day.exercises[0]?.id ?? null);
  const focused = day.exercises.find((row) => row.id === focusedId) ?? day.exercises[0];
  // Keep the selected row by identity across canonical reorders and saves;
  // fall back to the first remaining row after removal or first insertion.
  if (focusedId !== (focused?.id ?? null)) setFocusedId(focused?.id ?? null);
  const focusLocked = blocked || notesDirty || setEditor !== null;
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const editingId = editing?.id;
  useEffect(() => {
    if (editingId) notesRef.current?.focus();
  }, [editingId]);
  const [term, setTerm] = useState('');
  const searchRevision = useRef(0);
  const [query, setQuery] = useState<Search | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const canReorder = day.exercises.length <= 100;
  const ids = day.exercises.map((row) => row.id);
  const locked = blocked || structureBlocked || setEditor !== null || notesDirty || !canReorder;
  const [selectedRows, setSelectedRows] = useState<string[]>([]);
  const selected = new Set(selectedRows.filter((id) => ids.includes(id)));
  const sendOrder = (exerciseIds: string[]) => {
    if (locked) return;
    setSelectedRows([]);
    onWrite({ kind: 'reorder', exerciseIds });
  };
  const drag = useDraftReorder(ids, locked, sendOrder);
  const up = moveSelection(ids, selected, -1);
  const down = moveSelection(ids, selected, 1);

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    void searchTrainerExercises(query.term, query.page, trainerId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted && query.revision === searchRevision.current) {
          setResults({ kind: 'ready', ...data });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && query.revision === searchRevision.current) {
          setResults({ kind: 'error' });
        }
      });
    return () => controller.abort();
  }, [query, trainerId]);

  function search(page: number) {
    const value = term.trim();
    if (blocked || !value) return;
    const revision = ++searchRevision.current;
    setResults({ kind: 'loading' });
    setQuery({ term: value, page, revision });
  }

  function saveNotes(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!blocked && notesDirty && editing) {
      onWrite({ kind: 'notes', rowId: editing.id, notes: editing.value.trim() || null });
    }
  }

  return (
    <>
      <section
        id="builder-exercises"
        aria-labelledby="program-exercise-title"
        className="min-w-0 space-y-4 rounded-xl border bg-card p-5"
      >
        <h2 id="program-exercise-title" className="text-xl font-semibold">
          {t.programExerciseHeading}
        </h2>
        {day.exercises.length > 1 && canReorder && (
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm text-muted-foreground">{t.programOrderHelp}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={locked}
                onClick={() => setSelectedRows(selected.size === ids.length ? [] : ids)}
              >
                {selected.size === ids.length ? t.programOrderClear : t.programOrderSelectAll}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={locked || !up}
                onClick={() => up && sendOrder(up)}
              >
                {t.programOrderSelectedUp}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={locked || !down}
                onClick={() => down && sendOrder(down)}
              >
                {t.programOrderSelectedDown}
              </Button>
              <span className="text-xs">
                {t.programOrderSelected}: {selected.size}
              </span>
            </div>
          </div>
        )}
        {day.exercises.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.programExerciseEmpty}</p>
        ) : (
          <ol aria-label={t.programExerciseOrder} className="divide-y divide-border">
            {day.exercises.map((exercise, index) => (
              <li
                key={exercise.id}
                className={
                  'space-y-2 rounded-lg p-2' +
                  (focused?.id === exercise.id ? ' bg-primary/5 ring-1 ring-primary/60' : '') +
                  (drag.target === exercise.id ? ' ring-2 ring-primary rounded-lg' : '')
                }
                onDragOver={(event) => drag.over(event, exercise.id)}
                onDrop={(event) => drag.drop(event, exercise.id)}
              >
                {day.exercises.length > 1 && canReorder && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selected.has(exercise.id)}
                      disabled={locked}
                      aria-label={t.programOrderSelect + ' ' + exercise.exerciseNameSnapshot}
                      onChange={(event) =>
                        setSelectedRows((current) =>
                          event.target.checked
                            ? [...current, exercise.id]
                            : current.filter((id) => id !== exercise.id),
                        )
                      }
                    />
                    <span
                      data-testid="exercise-drag-handle"
                      draggable={!locked}
                      onDragStart={(event) => drag.start(event, exercise.id)}
                      onDragEnd={drag.end}
                      aria-hidden="true"
                      className="cursor-grab rounded border px-2 py-1 select-none"
                    >
                      ⠿
                    </span>
                    <select
                      aria-label={t.programOrderPosition + ' ' + exercise.exerciseNameSnapshot}
                      value={index}
                      disabled={locked}
                      className="rounded border bg-background p-1 text-sm"
                      onChange={(event) => {
                        const next = moveToIndex(ids, exercise.id, Number(event.target.value));
                        if (next) sendOrder(next);
                      }}
                    >
                      {ids.map((id, position) => (
                        <option key={id} value={position}>
                          {t.programOrderPosition} {position + 1}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={focused?.id === exercise.id}
                    aria-controls="builder-parameters"
                    disabled={focusLocked}
                    onClick={() => {
                      setFocusedId(exercise.id);
                      onEdit(null);
                    }}
                    className="min-h-11 w-full text-left font-medium break-words focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-70"
                  >
                    {exercise.exerciseNameSnapshot}
                  </button>
                  <p className="text-xs text-muted-foreground">
                    {t.programExerciseSets} {exercise.sets.length}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={focusLocked || editing?.id === exercise.id}
                    onClick={() => {
                      setFocusedId(exercise.id);
                      onEdit({ id: exercise.id, value: exercise.notes ?? '' });
                    }}
                  >
                    {t.programExerciseEditNotes}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={
                      blocked ||
                      structureBlocked ||
                      setEditor !== null ||
                      notesDirty ||
                      !canReorder ||
                      index === 0
                    }
                    aria-label={t.programExerciseMoveUp + ' ' + exercise.exerciseNameSnapshot}
                    onClick={() => onWrite({ kind: 'move', rowId: exercise.id, direction: -1 })}
                  >
                    {t.programExerciseMoveUp}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={
                      blocked ||
                      structureBlocked ||
                      setEditor !== null ||
                      notesDirty ||
                      !canReorder ||
                      index === day.exercises.length - 1
                    }
                    aria-label={t.programExerciseMoveDown + ' ' + exercise.exerciseNameSnapshot}
                    onClick={() => onWrite({ kind: 'move', rowId: exercise.id, direction: 1 })}
                  >
                    {t.programExerciseMoveDown}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={blocked || structureBlocked || setEditor !== null || notesDirty}
                    onClick={() => {
                      if (window.confirm(t.programExerciseConfirmDelete))
                        onWrite({ kind: 'remove', rowId: exercise.id });
                    }}
                  >
                    {t.programExerciseRemove}
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        )}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            search(1);
          }}
          method="get"
          className="space-y-2"
        >
          <label htmlFor="program-exercise-search" className="text-sm font-medium">
            {t.programExerciseSearch}
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="program-exercise-search"
              type="search"
              maxLength={100}
              value={term}
              disabled={blocked}
              onChange={(event) => {
                searchRevision.current += 1;
                setTerm(event.target.value);
                setResults(null);
                setQuery(null);
              }}
              className="min-w-0 flex-1"
            />
            <Button type="submit" size="touch" variant="outline" disabled={blocked || !term.trim()}>
              {t.programExerciseSearchAction}
            </Button>
          </div>
        </form>
        {results?.kind === 'loading' && (
          <p role="status" className="text-sm">
            {t.programExerciseSearching}
          </p>
        )}
        {results?.kind === 'error' && (
          <p role="alert" className="text-sm text-destructive">
            {t.programExerciseSearchError}
          </p>
        )}
        {results?.kind === 'ready' && query && (
          <div className="space-y-2">
            {results.items.length === 0 ? (
              <p role="status" className="text-sm text-muted-foreground">
                {t.programExerciseNoMatches}
              </p>
            ) : (
              <ul aria-label={t.programExerciseResults} className="divide-y divide-border">
                {results.items.map((entry) => {
                  const added = day.exercises.some((exercise) => exercise.exerciseId === entry.id);
                  return (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span className="min-w-0 break-words">{entry.name}</span>
                      <Button
                        type="button"
                        size="touch"
                        variant="outline"
                        disabled={
                          blocked || structureBlocked || setEditor !== null || notesDirty || added
                        }
                        onClick={() => onWrite({ kind: 'add', exerciseId: entry.id })}
                        aria-label={
                          (added ? t.programExerciseAdded : t.programExerciseAdd) + ' ' + entry.name
                        }
                      >
                        {added ? t.programExerciseAdded : t.programExerciseAdd}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            {(query.page > 1 || query.page < results.pages) && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={blocked || query.page === 1}
                  onClick={() => search(query.page - 1)}
                >
                  {t.previousPage}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={blocked || query.page >= results.pages}
                  onClick={() => search(query.page + 1)}
                >
                  {t.nextPage}
                </Button>
              </div>
            )}
          </div>
        )}
      </section>
      <section
        id="builder-parameters"
        aria-labelledby="builder-parameters-heading"
        className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5 md:col-span-2 xl:col-span-1"
      >
        <h2 id="builder-parameters-heading" className="text-xl font-semibold">
          {t.programBuilderParameters}
        </h2>
        {focused ? (
          <>
            <h3 className="break-words font-semibold">{focused.exerciseNameSnapshot}</h3>
            <a
              href="#builder-exercises"
              className="inline-flex min-h-11 items-center text-sm underline underline-offset-4 xl:hidden"
            >
              {t.programExerciseHeading}
            </a>
            {focused.notes && editing?.id !== focused.id && (
              <p className="text-sm break-words whitespace-pre-wrap">{focused.notes}</p>
            )}
            {editing?.id === focused.id && (
              <form method="post" onSubmit={saveNotes} className="space-y-2">
                <label htmlFor={'exercise-notes-' + focused.id} className="text-sm font-medium">
                  {t.programExerciseNotes}
                </label>
                <textarea
                  ref={notesRef}
                  id={'exercise-notes-' + focused.id}
                  rows={3}
                  maxLength={5000}
                  disabled={blocked}
                  value={editing.value}
                  name="notes"
                  onChange={(event) => onEdit({ id: focused.id, value: event.target.value })}
                  className="block w-full rounded-lg border border-input bg-background p-2"
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" size="touch" disabled={blocked || !notesDirty}>
                    {t.programBuilderApplyNotes}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="touch"
                    disabled={blocked}
                    onClick={() => onEdit(null)}
                  >
                    {t.programExerciseCancelNotes}
                  </Button>
                </div>
              </form>
            )}
            <TrainerDraftSets
              key={focused.id}
              exercise={focused}
              blocked={blocked || notesDirty}
              structureBlocked={structureBlocked}
              editor={setEditor}
              onEdit={onEditSet}
              onWrite={onWriteSet}
            />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t.programBuilderSelectExercise}</p>
        )}
      </section>
    </>
  );
}
