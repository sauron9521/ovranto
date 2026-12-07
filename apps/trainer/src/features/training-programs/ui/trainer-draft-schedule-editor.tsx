'use client';

import type { Locale } from '@ovranto/i18n';
import { Button, Input } from '@ovranto/ui-web';
import { useLocale } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type SubmitEvent } from 'react';

import { getTrainerCopy } from '@/shared/i18n/copy';
import type { DraftDay, DraftSchedule } from '@/shared/lib/program-draft-schedule';
import {
  validateDraftDay,
  type DayFieldErrors,
  type DayFields,
} from '../lib/write-trainer-draft-day';
import { duplicateTrainerDraftDay } from '../lib/duplicate-trainer-draft-day';
import { maxContentChanges } from '../lib/draft-content-changes';
import { planDraftStructure } from '../lib/draft-structural-plan';
import { replaceLocalDay, applyLocalExercise, applyLocalSet } from '../lib/local-draft-structure';
import { useDraftRecovery } from './use-draft-recovery';
import { TrainerTemplateImport } from './trainer-template-import';
import { freeTemplateSlots, importWorkoutTemplate } from '../lib/import-workout-template';
import type { TemplateSnapshot } from '@/shared/lib/template-editor';
import { TrainerDraftRecoveryPanel } from './trainer-draft-recovery-panel';
import { writeTrainerDraftContent } from '../lib/write-trainer-draft-content';
import type { DraftScheduleWriteResult } from '../lib/request-draft-schedule';
import type { DraftExerciseWrite } from '../lib/write-trainer-draft-exercise';
import { TrainerDraftExercises, type ExerciseNotes } from './trainer-draft-exercises';

import type { SetEditor } from './trainer-draft-sets';
import type { DraftSetWrite } from '../lib/write-trainer-draft-set';

function fieldsFor(day: DraftDay | undefined, schedule: DraftSchedule): DayFields {
  if (day) {
    return {
      weekNumber: String(day.weekNumber),
      dayNumber: String(day.dayNumber),
      title: day.title,
      notes: day.notes ?? '',
    };
  }
  const used = new Set(schedule.days.map((row) => (row.weekNumber - 1) * 7 + row.dayNumber));
  let slot = 1;
  while (used.has(slot)) slot += 1;
  return {
    weekNumber: String(Math.min(Math.ceil(slot / 7), schedule.durationWeeks ?? 52)),
    dayNumber: String(((slot - 1) % 7) + 1),
    title: '',
    notes: '',
  };
}

export function TrainerDraftScheduleEditor({
  initial,
  initialRevision,
  programTitle,
  trainerId,
}: {
  initial: DraftSchedule;
  initialRevision: string;
  programTitle: string;
  trainerId: string;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const recovery = useDraftRecovery(trainerId, initial, programTitle);
  const [schedule, setSchedule] = useState(initial);
  const [baseline, setBaseline] = useState(initial);
  const [revision, setRevision] = useState<string | null>(initialRevision);
  const plan = useMemo(() => planDraftStructure(baseline, schedule), [baseline, schedule]);
  const changeCount = plan.kind === 'ready' ? plan.changes.length : 0;
  const staged = changeCount > 0;
  const [selected, setSelected] = useState<string | null>(initial.days[0]?.id ?? null);
  const [fields, setFields] = useState(() => fieldsFor(initial.days[0], initial));
  const [errors, setErrors] = useState<DayFieldErrors>({});
  const [outcome, setOutcome] = useState<DraftScheduleWriteResult['kind'] | null>(null);
  const [exerciseNotes, setExerciseNotes] = useState<ExerciseNotes | null>(null);
  const [setEditor, setSetEditor] = useState<SetEditor | null>(null);
  const [pending, setPending] = useState(false);
  const [limitReached, setLimitReached] = useState(false);
  const [copySlot, setCopySlot] = useState<number | null>(null);
  const [weekFilter, setWeekFilter] = useState<number | null>(null);
  const inFlight = useRef(false);
  const leaving = useRef(false);
  const day = schedule.days.find((row) => row.id === selected);
  const original = fieldsFor(day, schedule);
  const availableSlots = Array.from(
    { length: (schedule.durationWeeks ?? 52) * 7 },
    (_, index) => index + 1,
  ).filter(
    (slot) =>
      !schedule.days.some(
        (row) => row.id !== day?.id && (row.weekNumber - 1) * 7 + row.dayNumber === slot,
      ),
  );
  const copySlots = availableSlots.filter(
    (slot) => !day || slot !== (day.weekNumber - 1) * 7 + day.dayNumber,
  );
  const destination = copySlot !== null && copySlots.includes(copySlot) ? copySlot : copySlots[0];
  const currentSlot = (Number(fields.weekNumber) - 1) * 7 + Number(fields.dayNumber);
  const slotValue =
    Number.isInteger(Number(fields.weekNumber)) &&
    Number.isInteger(Number(fields.dayNumber)) &&
    Number(fields.dayNumber) >= 1 &&
    Number(fields.dayNumber) <= 7 &&
    availableSlots.includes(currentSlot)
      ? String(currentSlot)
      : '';
  const visibleDays =
    weekFilter === null
      ? schedule.days
      : schedule.days.filter((row) => row.weekNumber === weekFilter);

  const dayDirty = (Object.keys(fields) as (keyof DayFields)[]).some(
    (field) => fields[field] !== original[field],
  );
  const notesDirty =
    exerciseNotes !== null &&
    exerciseNotes.value !==
      (day?.exercises.find((row) => row.id === exerciseNotes.id)?.notes ?? '');
  const formDirty = dayDirty || notesDirty || setEditor !== null;
  const dirty = formDirty || staged;
  const accessLost = outcome === 'unauthenticated' || outcome === 'unavailable';
  const needsRefresh = outcome === 'conflict' || outcome === 'uncertain';
  const blocked = pending || needsRefresh || !recovery.loaded || recovery.candidate !== null;

  useEffect(() => {
    if (!blocked && !accessLost) inFlight.current = false;
  }, [blocked, accessLost, outcome]);

  // Leaving through a standard browser action or a shell link must respect unsaved input.
  useEffect(() => {
    if (accessLost || (!dirty && !pending)) return;
    const onUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onLink = (event: MouseEvent) => {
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
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onLink, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onLink, true);
    };
  }, [accessLost, dirty, pending, t.programDayLeave]);

  function select(next: DraftDay | undefined) {
    if (inFlight.current || needsRefresh || (next?.id ?? null) === selected) return;
    if (formDirty && !window.confirm(t.programDayLeave)) return;
    setLimitReached(false);
    setSelected(next?.id ?? null);
    setCopySlot(null);
    if (!next) setWeekFilter(null);
    setFields(fieldsFor(next, schedule));
    setExerciseNotes(null);
    setSetEditor(null);
    setErrors({});
    setOutcome(null);
  }

  function copyDayDetails() {
    if (
      !day ||
      inFlight.current ||
      blocked ||
      formDirty ||
      schedule.days.length >= (schedule.durationWeeks ?? 52) * 7
    )
      return;
    const next = fieldsFor(undefined, schedule);
    setSelected(null);
    setWeekFilter(null);
    setFields({ ...next, title: day.title, notes: day.notes ?? '' });
    setExerciseNotes(null);
    setSetEditor(null);
    setErrors({});
    setOutcome(null);
  }

  function duplicateDay() {
    if (!day || inFlight.current || blocked || dirty || destination === undefined) return;
    const weekNumber = Math.ceil(destination / 7);
    const dayNumber = ((destination - 1) % 7) + 1;
    if (
      !window.confirm(
        t.programDayDuplicateConfirm +
          ' ' +
          t.programDayWeek +
          ' ' +
          weekNumber +
          ' · ' +
          t.programDayNumber +
          ' ' +
          dayNumber +
          '?',
      )
    )
      return;
    void apply(() => duplicateTrainerDraftDay(schedule, day.id, { weekNumber, dayNumber }));
  }

  function change(field: keyof DayFields, value: string) {
    setFields((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setOutcome(null);
  }

  async function apply(write: () => Promise<DraftScheduleWriteResult>) {
    if (inFlight.current || needsRefresh || staged) return;
    inFlight.current = true;
    setPending(true);
    setOutcome(null);
    let result: DraftScheduleWriteResult;
    try {
      result = await write();
    } catch {
      // Unexpected failures may occur after a write has reached the server.
      result = { kind: 'uncertain' };
    }
    setOutcome(result.kind);
    if (result.kind === 'saved') {
      setSchedule(result.schedule);
      setBaseline(result.schedule);
      setRevision(null);
      setWeekFilter(null);
      const next =
        result.schedule.days.find((row) => row.id === result.workoutId) ?? result.schedule.days[0];
      setSelected(next?.id ?? null);
      setCopySlot(null);
      setFields(fieldsFor(next, result.schedule));
      setExerciseNotes(null);
      setSetEditor(null);
      setErrors({});
    }
    setPending(false);
  }

  function stage(next: DraftSchedule) {
    if (inFlight.current || blocked) return false;
    const nextPlan = planDraftStructure(baseline, next);
    if (nextPlan.kind === 'limit') {
      setLimitReached(true);
      return false;
    }
    if (nextPlan.kind !== 'ready') {
      setOutcome('invalid');
      return false;
    }
    if (nextPlan.changes.length) recovery.persist(baseline, next, revision);
    else recovery.clear();
    setLimitReached(false);
    setSchedule(next);
    setOutcome(null);
    return true;
  }

  function importTemplate(
    snapshot: TemplateSnapshot,
    slot: number,
    names: ReadonlyMap<string, string>,
  ) {
    if (inFlight.current || blocked || formDirty || accessLost) return false;
    const result = importWorkoutTemplate(baseline, schedule, snapshot, slot, names);
    if (result.kind !== 'ready') {
      if (result.kind === 'limit') setLimitReached(true);
      else setOutcome('invalid');
      return false;
    }
    if (!stage(result.schedule)) return false;
    setSelected(result.day.id);
    setFields(fieldsFor(result.day, result.schedule));
    setWeekFilter(null);
    setCopySlot(null);
    setExerciseNotes(null);
    setSetEditor(null);
    setErrors({});
    return true;
  }

  async function saveContent() {
    if (inFlight.current || blocked || formDirty || !staged) return;
    inFlight.current = true;
    setPending(true);
    setOutcome(null);
    const result = await writeTrainerDraftContent(baseline, schedule, programTitle, revision).catch(
      () => ({ kind: 'uncertain' }) as const,
    );
    if (result.kind === 'saved') {
      recovery.clear();
      setBaseline(result.schedule);
      setSchedule(result.schedule);
      setRevision(result.revision);
      setExerciseNotes(null);
      setFields(
        fieldsFor(
          result.schedule.days.find((row) => row.id === selected),
          result.schedule,
        ),
      );
    }
    setOutcome(result.kind);
    setLimitReached(false);
    setPending(false);
  }

  function discardContent() {
    if (
      inFlight.current ||
      blocked ||
      !staged ||
      formDirty ||
      !window.confirm(t.programBuilderDiscardConfirm)
    )
      return;
    recovery.clear();
    setLimitReached(false);
    setSchedule(baseline);
    const next = baseline.days.find((row) => row.id === selected) ?? baseline.days[0];
    setSelected(next?.id ?? null);
    setCopySlot(null);
    setWeekFilter(null);
    setFields(fieldsFor(next, baseline));
    setExerciseNotes(null);
    setSetEditor(null);
    setErrors({});
    setOutcome(null);
  }

  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || blocked || setEditor !== null || notesDirty || !dayDirty) return;
    const { errors: invalid, body } = validateDraftDay(fields, schedule.durationWeeks ?? 52);
    setErrors(invalid);
    if (Object.keys(invalid).length) return;
    const next: DraftDay = {
      id: day?.id ?? crypto.randomUUID(),
      weekNumber: body.weekNumber,
      dayNumber: body.dayNumber,
      title: body.title,
      notes: body.notes,
      exercises: day?.exercises ?? [],
    };
    if (stage(replaceLocalDay(schedule, next))) {
      setSelected(next.id);
      setFields(fieldsFor(next, schedule));
      setErrors({});
      setWeekFilter(null);
      setCopySlot(null);
    }
  }
  function remove() {
    if (!day || inFlight.current || blocked || formDirty) return;
    if (!window.confirm(t.programDayConfirmDelete)) return;
    const next = { ...schedule, days: schedule.days.filter((row) => row.id !== day.id) };
    if (stage(next)) {
      setSelected(next.days[0]?.id ?? null);
      setFields(fieldsFor(next.days[0], next));
      setExerciseNotes(null);
      setSetEditor(null);
      setCopySlot(null);
      setWeekFilter(null);
      setErrors({});
    }
  }

  function editExercise(next: ExerciseNotes | null) {
    if (inFlight.current || blocked || dayDirty || setEditor !== null) return;
    if (notesDirty && next?.id !== exerciseNotes?.id && !window.confirm(t.programDayLeave)) return;
    setExerciseNotes(next);
    setLimitReached(false);
    setOutcome(null);
  }

  function writeExercise(write: DraftExerciseWrite) {
    if (!day || dayDirty || setEditor !== null || (notesDirty && write.kind !== 'notes')) return;
    const next = applyLocalExercise(day, write);
    if (next && stage(replaceLocalDay(schedule, next))) setExerciseNotes(null);
  }

  function editSet(next: SetEditor | null) {
    if (inFlight.current || blocked || dayDirty || notesDirty) return;
    if (
      next &&
      setEditor &&
      (next.exerciseId !== setEditor.exerciseId || next.setId !== setEditor.setId)
    )
      return;
    setExerciseNotes(null);
    setSetEditor(next);
    setLimitReached(false);
    setOutcome(null);
  }

  function writeSet(write: DraftSetWrite) {
    if (!day || dayDirty || notesDirty) return;
    if (
      setEditor &&
      (write.exerciseId !== setEditor.exerciseId ||
        (write.kind === 'edit'
          ? write.setId !== setEditor.setId
          : write.kind !== 'add' || setEditor.setId !== null))
    )
      return;
    const next = applyLocalSet(day, write);
    if (next && stage(replaceLocalDay(schedule, next))) setSetEditor(null);
  }

  const detailHref = '/workspace/programs/' + schedule.programId;
  const messages = {
    invalid: t.programEditorRejected,
    conflict: t.programEditorConflict,
    uncertain: t.programDayUncertain,
    rate_limited: t.programDraftRateLimited,
    unavailable: t.programDayUnavailable,
    unauthenticated: t.programAssignUnauthenticated,
  };

  if (recovery.candidate) {
    return (
      <TrainerDraftRecoveryPanel
        record={recovery.candidate}
        fresh={{ revision: initialRevision, schedule: initial, title: programTitle }}
        problem={recovery.problem}
        onRestore={(working) => {
          if (!recovery.restore(initial, working, initialRevision)) return;
          setBaseline(initial);
          setRevision(initialRevision);
          setSchedule(working);
          const next = working.days[0];
          setSelected(next?.id ?? null);
          setFields(fieldsFor(next, working));
          setOutcome(null);
        }}
        onDiscard={recovery.discardCandidate}
      />
    );
  }

  if (accessLost) {
    return (
      <section className="space-y-4">
        <h1 className="text-3xl font-semibold">{t.programEditSchedule}</h1>
        <p role="alert">{messages[outcome]}</p>
        <Button asChild variant="outline" size="touch">
          <a href={outcome === 'unauthenticated' ? '/login' : '/workspace/programs'}>
            {outcome === 'unauthenticated' ? t.loginLink : t.programLibraryBack}
          </a>
        </Button>
      </section>
    );
  }

  return (
    <section aria-labelledby="program-schedule-title" className="space-y-6">
      <div className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="touch">
            <a href={detailHref}>{t.programDayBack}</a>
          </Button>
          <Button asChild variant="outline" size="touch">
            <a href={detailHref + '/settings'}>{t.programSettingsHeading}</a>
          </Button>
          <Button asChild variant="outline" size="touch">
            <a href={detailHref + '/preview'}>{t.programPreviewHeading}</a>
          </Button>
        </div>
        <h1 id="program-schedule-title" className="text-3xl font-semibold break-words">
          {programTitle}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t.programStatusDraft} · {t.programBuilderSaveHint}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="touch"
            disabled={blocked || formDirty || !staged}
            onClick={() => void saveContent()}
          >
            {t.programBuilderSaveDraft}
          </Button>
          <Button
            type="button"
            size="touch"
            variant="outline"
            disabled={blocked || formDirty || !staged}
            onClick={discardContent}
          >
            {t.programBuilderDiscard}
          </Button>
          <span className="text-sm" aria-live="polite">
            {t.programBuilderStaged}: {changeCount}/{maxContentChanges}
          </span>
        </div>
        {staged && (
          <p className="text-sm text-muted-foreground">{t.programBuilderStructuralLock}</p>
        )}
        <div className="space-y-1 rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={recovery.enabled}
              disabled={!recovery.loaded || pending}
              onChange={() => recovery.toggle(baseline, schedule, revision, staged)}
            />
            {t.programRecoveryOptIn}
          </label>
          <p className="text-xs text-muted-foreground">{t.programRecoveryPrivacy}</p>
          {recovery.problem && (
            <p role="alert" className="text-sm text-destructive">
              {t.programRecoveryProblem}
            </p>
          )}
        </div>
        <nav
          aria-label={t.programBuilderNavigation}
          className="flex flex-wrap gap-3 text-sm xl:hidden"
        >
          <a className="underline underline-offset-4" href="#builder-days">
            {t.programDayList}
          </a>
          {day && (
            <>
              <a className="underline underline-offset-4" href="#builder-exercises">
                {t.programExerciseHeading}
              </a>
              <a className="underline underline-offset-4" href="#builder-parameters">
                {t.programBuilderParameters}
              </a>
            </>
          )}
        </nav>
        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {pending
            ? t.programDaySaving
            : outcome === 'saved'
              ? t.programDaySaved
              : dirty
                ? t.programDayDirty
                : null}
        </p>
        {limitReached && (
          <p role="alert" className="text-sm text-destructive">
            {t.programBuilderLimit}
          </p>
        )}
        {outcome && outcome !== 'saved' && (
          <p role="alert" className="text-sm text-destructive">
            {messages[outcome]}
          </p>
        )}
        {needsRefresh && (
          <Button
            type="button"
            variant="outline"
            size="touch"
            onClick={() => {
              if (
                dirty &&
                !window.confirm(
                  recovery.enabled && !recovery.problem
                    ? t.programRecoveryReviewConfirm
                    : t.programBuilderDiscardConfirm,
                )
              )
                return;
              leaving.current = true;
              window.location.reload();
            }}
          >
            {t.programDayReload}
          </Button>
        )}
      </div>

      <div
        className={
          day
            ? 'grid items-start gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.5fr)]'
            : 'grid items-start gap-4'
        }
      >
        <div id="builder-days" className="min-w-0 space-y-4">
          <section
            aria-labelledby="program-day-list-title"
            className="min-w-0 space-y-4 rounded-xl border bg-card p-5"
          >
            <h2 id="program-day-list-title" className="text-xl font-semibold">
              {t.programDayList}
            </h2>
            {schedule.days.length > 0 && (
              <div className="space-y-1">
                <label htmlFor="program-week-filter" className="text-sm">
                  {t.programDayFilterWeek}
                </label>
                <select
                  id="program-week-filter"
                  value={weekFilter ?? ''}
                  disabled={blocked}
                  className="w-full rounded border bg-background p-2 text-sm"
                  onChange={(event) =>
                    setWeekFilter(event.target.value === '' ? null : Number(event.target.value))
                  }
                >
                  <option value="">{t.programDayAllWeeks}</option>
                  {[...new Set(schedule.days.map((row) => row.weekNumber))].map((week) => (
                    <option key={week} value={week}>
                      {t.programDayWeek} {week}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {schedule.days.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.programDayEmpty}</p>
            ) : (
              <ul className="divide-y divide-border">
                {visibleDays.map((row) => (
                  <li key={row.id} className="py-1">
                    <button
                      type="button"
                      aria-pressed={row.id === selected}
                      disabled={blocked}
                      onClick={() => select(row)}
                      className="flex min-h-11 w-full flex-col items-start rounded-lg px-3 py-2 text-left hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary disabled:opacity-60"
                    >
                      <span className="break-words font-medium">{row.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {t.programDayWeek} {row.weekNumber} · {t.programDayNumber} {row.dayNumber}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {weekFilter !== null && day && day.weekNumber !== weekFilter && (
              <p className="text-xs text-muted-foreground">{t.programDayFilteredSelection}</p>
            )}
            <Button
              type="button"
              size="touch"
              variant="outline"
              onClick={() => select(undefined)}
              disabled={
                blocked ||
                selected === null ||
                schedule.days.length === (schedule.durationWeeks ?? 52) * 7
              }
            >
              {t.programDayAdd}
            </Button>
          </section>

          <TrainerTemplateImport
            trainerId={trainerId}
            slots={freeTemplateSlots(schedule)}
            disabled={blocked || formDirty}
            onImport={importTemplate}
          />
          <form
            noValidate
            method="post"
            onSubmit={save}
            className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5"
          >
            <h2 className="text-xl font-semibold">{day ? t.programDayEdit : t.programDayNew}</h2>
            {day && (
              <p className="text-sm text-muted-foreground">
                {t.programDayExercises} {day.exercises.length}
              </p>
            )}
            <fieldset disabled={blocked || setEditor !== null || notesDirty} className="space-y-4">
              <div className="space-y-1">
                <label htmlFor="program-day-name" className="text-sm font-medium">
                  {t.programDayName}
                </label>
                <Input
                  id="program-day-name"
                  name="title"
                  maxLength={120}
                  value={fields.title}
                  onChange={(event) => change('title', event.target.value)}
                  required
                  aria-invalid={errors.title || undefined}
                  aria-describedby={errors.title ? 'program-day-name-error' : undefined}
                />
                {errors.title && (
                  <p id="program-day-name-error" role="alert" className="text-sm text-destructive">
                    {t.programDraftNameError}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <label htmlFor="program-day-quick-slot" className="text-sm font-medium">
                  {t.programDayQuickSlot}
                </label>
                <select
                  id="program-day-quick-slot"
                  className="w-full rounded border bg-background p-2"
                  value={slotValue}
                  onChange={(event) => {
                    const slot = Number(event.target.value);
                    if (!availableSlots.includes(slot)) return;
                    setFields((current) => ({
                      ...current,
                      weekNumber: String(Math.ceil(slot / 7)),
                      dayNumber: String(((slot - 1) % 7) + 1),
                    }));
                    setErrors((current) => ({
                      ...current,
                      weekNumber: undefined,
                      dayNumber: undefined,
                    }));
                    setOutcome(null);
                  }}
                >
                  <option value="" disabled>
                    {t.programDayChooseSlot}
                  </option>
                  {availableSlots.map((slot) => (
                    <option key={slot} value={slot}>
                      {t.programDayWeek} {Math.ceil(slot / 7)} · {t.programDayNumber}{' '}
                      {((slot - 1) % 7) + 1}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 min-[480px]:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                {(['weekNumber', 'dayNumber'] as const).map((field) => {
                  const id = 'program-day-' + field;
                  const max = field === 'weekNumber' ? (schedule.durationWeeks ?? 52) : 7;
                  return (
                    <div key={field} className="space-y-1">
                      <label htmlFor={id} className="text-sm font-medium">
                        {field === 'weekNumber' ? t.programDayWeek : t.programDayNumber} (1–{max})
                      </label>
                      <Input
                        id={id}
                        name={field}
                        inputMode="numeric"
                        value={fields[field]}
                        onChange={(event) => change(field, event.target.value)}
                        required
                        aria-invalid={errors[field] || undefined}
                        aria-describedby={errors[field] ? id + '-error' : undefined}
                      />
                      {errors[field] && (
                        <p id={id + '-error'} role="alert" className="text-sm text-destructive">
                          {t.programDayNumberError} {max}.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="space-y-1">
                <label htmlFor="program-day-notes" className="text-sm font-medium">
                  {t.programDayNotes}
                </label>
                <textarea
                  id="program-day-notes"
                  name="notes"
                  rows={4}
                  maxLength={5000}
                  value={fields.notes}
                  onChange={(event) => change('notes', event.target.value)}
                  aria-invalid={errors.notes || undefined}
                  aria-describedby={errors.notes ? 'program-day-notes-error' : undefined}
                  className="block w-full rounded-lg border border-input bg-background p-3"
                />
                {errors.notes && (
                  <p id="program-day-notes-error" role="alert" className="text-sm text-destructive">
                    {t.programDraftDescriptionError}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-3">
                <Button
                  type="submit"
                  size="touch"
                  disabled={blocked || setEditor !== null || notesDirty || !dayDirty}
                >
                  {t.programBuilderApplyDay}
                </Button>
                {day && (
                  <Button type="button" size="touch" variant="outline" onClick={remove}>
                    {t.programDayDelete}
                  </Button>
                )}
              </div>
            </fieldset>
            {day && (
              <div className="space-y-1">
                <Button
                  type="button"
                  size="touch"
                  variant="outline"
                  disabled={
                    blocked || dirty || schedule.days.length >= (schedule.durationWeeks ?? 52) * 7
                  }
                  onClick={copyDayDetails}
                >
                  {t.programDayCopyDetails}
                </Button>
                <p className="text-xs text-muted-foreground">{t.programDayCopyDetailsHint}</p>
              </div>
            )}
            {day && (
              <div className="space-y-2 rounded-lg border p-3">
                <p className="font-medium">{t.programDayDuplicateFull}</p>
                <p className="text-xs text-muted-foreground">{t.programDayDuplicateHint}</p>
                {copySlots.length > 0 ? (
                  <div className="space-y-2">
                    <label htmlFor="program-day-copy-slot" className="text-sm">
                      {t.programDayDuplicateSlot}
                    </label>
                    <select
                      id="program-day-copy-slot"
                      value={destination}
                      disabled={blocked || dirty}
                      onChange={(event) => setCopySlot(Number(event.target.value))}
                      className="w-full rounded border bg-background p-2"
                    >
                      {copySlots.map((slot) => (
                        <option key={slot} value={slot}>
                          {t.programDayWeek} {Math.ceil(slot / 7)} · {t.programDayNumber}{' '}
                          {((slot - 1) % 7) + 1}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      size="touch"
                      variant="outline"
                      disabled={blocked || dirty}
                      onClick={duplicateDay}
                    >
                      {t.programDayDuplicateAction}
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">{t.programDayDuplicateNoSlot}</p>
                )}
              </div>
            )}
          </form>
        </div>
        {day && (
          <TrainerDraftExercises
            key={day.id}
            day={day}
            trainerId={trainerId}
            blocked={blocked || dayDirty}
            editing={exerciseNotes}
            notesDirty={notesDirty}
            onEdit={editExercise}
            onWrite={writeExercise}
            setEditor={setEditor}
            onEditSet={editSet}
            onWriteSet={writeSet}
          />
        )}
      </div>
    </section>
  );
}
