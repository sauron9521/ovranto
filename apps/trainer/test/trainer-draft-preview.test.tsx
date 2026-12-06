// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TrainerDraftPreview } from '../src/features/training-programs/ui/trainer-draft-preview';
import { getTrainerCopy } from '../src/shared/i18n/copy';
import { parseDraftPreview, summarizeDraftPreview } from '../src/shared/lib/program-draft-preview';

const uuid = (n: number) => '123e4567-e89b-42d3-a456-42661417400' + n;
const programId = uuid(1);
const id = uuid(2);
const dayId = uuid(3);
const exerciseId = uuid(4);
const set = {
  id: uuid(5),
  programExerciseId: exerciseId,
  setNumber: 1,
  setType: 'WORKING',
  notes: 'Slow tempo',
  plannedReps: 8,
  plannedWeightKg: '62.5',
  plannedDurationSeconds: null,
  plannedDistanceMeters: null,
  restSeconds: 0,
  targetRpe: '8.5',
  targetRir: 0,
};
const workout = {
  id: dayId,
  versionId: id,
  weekNumber: 2,
  dayNumber: 3,
  title: 'Lower body',
  notes: 'Day note',
  exercises: [
    {
      id: exerciseId,
      workoutId: dayId,
      exerciseId: uuid(6),
      exerciseNameSnapshot: 'Squat',
      exerciseTypeSnapshot: 'STRENGTH',
      sortOrder: 1,
      notes: 'Exercise note',
      sets: [set],
    },
  ],
};
const raw = {
  id,
  programId,
  version: 2,
  status: 'DRAFT',
  title: 'Strength plan',
  description: 'A plan',
  durationWeeks: 4,
  workouts: [workout],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-06T12:00:00.000Z',
};
const t = getTrainerCopy('en');

describe('draft preview', () => {
  afterEach(cleanup);

  it('projects a single canonical version and summarizes sparse weeks and every nested item', () => {
    const preview = parseDraftPreview(
      { ...raw, workouts: [{ ...workout, id: uuid(7), weekNumber: 4, exercises: [] }, workout] },
      programId,
      id,
    )!;
    const summary = summarizeDraftPreview(preview);
    expect(summary.weeks.map((week) => week.number)).toEqual([2, 4]);
    expect(summary.counts).toEqual({ weeks: 2, days: 2, exercises: 1, sets: 1 });
    expect(summary.issues).toEqual([{ code: 'EMPTY_WORKOUT', workoutIndex: 1 }]);
  });

  it.each([
    { status: 'PUBLISHED' },
    { id: uuid(7) },
    { programId: uuid(7) },
    { version: 0 },
    { version: 1.5 },
    { title: ' ' },
    { description: undefined },
    { durationWeeks: 1 },
  ])('fails closed on malformed or non-draft response %j', (changes) => {
    expect(parseDraftPreview({ ...raw, ...changes }, programId, id)).toBeNull();
  });

  it('renders an empty draft with a blocker and no publication action', () => {
    render(
      <TrainerDraftPreview
        preview={parseDraftPreview({ ...raw, workouts: [] }, programId, id)!}
        t={t}
        allowPublish
      />,
    );
    expect(screen.getByText('Add at least one training day.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /publish/i })).toBeNull();
  });

  it('shows all blockers and links to their days', () => {
    const incomplete = { ...workout, exercises: [{ ...workout.exercises[0], sets: [] }] };
    render(
      <TrainerDraftPreview
        preview={parseDraftPreview(
          {
            ...raw,
            workouts: [incomplete, { ...workout, id: uuid(7), weekNumber: 4, exercises: [] }],
          },
          programId,
          id,
        )!}
        t={t}
      />,
    );
    const validation = screen.getByRole('region', { name: 'Pre-publication validation' });
    expect(within(validation).getByText('Structural issues: 2')).toBeTruthy();
    expect(within(validation).getByText(/Squat — Add at least one set/)).toBeTruthy();
    expect(
      within(validation)
        .getByRole('link', { name: /Week 2/ })
        .getAttribute('href'),
    ).toBe('#preview-day-' + dayId);
    expect(within(validation).getByText(/Add at least one exercise to the day/)).toBeTruthy();
  });

  it('renders all set targets, zero values and notes with a qualified validation result', () => {
    render(<TrainerDraftPreview preview={parseDraftPreview(raw, programId, id)!} t={t} />);
    expect(screen.getByText('No structural issues found.')).toBeTruthy();
    expect(screen.getByText(/verified by the server during publication/)).toBeTruthy();
    expect(screen.getByText('62.5')).toBeTruthy();
    expect(screen.getByText('8.5')).toBeTruthy();
    expect(screen.getAllByText('0')).toHaveLength(2);
    expect(screen.getByText('Day note')).toBeTruthy();
    expect(screen.getByText('Exercise note')).toBeTruthy();
    expect(screen.getByText('Slow tempo')).toBeTruthy();
    expect(screen.queryByText('Duration (s)')).toBeNull();
  });
  it('exposes publication only for a structurally valid draft', () => {
    render(
      <TrainerDraftPreview
        preview={parseDraftPreview(raw, programId, id)!}
        t={t}
        allowPublish
        revision={'a'.repeat(64)}
      />,
    );
    expect(screen.getByRole('button', { name: 'Publish version' })).toBeTruthy();
  });
  it('renders immutable published snapshots without edit or publish actions', () => {
    render(
      <TrainerDraftPreview preview={parseDraftPreview(raw, programId, id)!} t={t} published />,
    );
    expect(screen.getByText(/Published versions are immutable/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Edit schedule' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Publish version' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Pre-publication validation' })).toBeNull();
  });
  it.each(['uk', 'en'] as const)(
    'renders an archived draft with no mutation or editing links in %s',
    (locale) => {
      const copy = getTrainerCopy(locale);
      render(
        <TrainerDraftPreview
          preview={parseDraftPreview(raw, programId, id)!}
          t={copy}
          archived
          allowPublish
          allowAssign
        />,
      );
      expect(screen.getByText(copy.programArchivedDraftHint)).toBeTruthy();
      expect(screen.getByText('Slow tempo')).toBeTruthy();
      expect(screen.queryByRole('link', { name: copy.programEditSchedule })).toBeNull();
      expect(screen.queryByRole('link', { name: copy.programSettingsHeading })).toBeNull();
      expect(screen.queryByRole('button', { name: copy.programPublishAction })).toBeNull();
      expect(screen.queryByRole('link', { name: copy.programAssignChooseClient })).toBeNull();
      expect(screen.queryByRole('region', { name: copy.programPreviewValidation })).toBeNull();
    },
  );
  it.each(['uk', 'en'] as const)(
    'shows localized saved exercise type and real UTC timestamps in %s',
    (locale) => {
      const copy = getTrainerCopy(locale);
      render(
        <TrainerDraftPreview
          preview={parseDraftPreview(raw, programId, id)!}
          t={copy}
          locale={locale}
        />,
      );
      expect(
        screen.getByText(copy.programExerciseType + ': ' + copy.programExerciseStrength),
      ).toBeTruthy();
      expect(document.querySelectorAll('time')).toHaveLength(2);
      expect(document.querySelector('time')?.getAttribute('datetime')).toBe(raw.createdAt);
      expect(document.querySelector('time')?.textContent).toContain('UTC');
    },
  );
  it('does not fabricate a type or date for malformed display-only metadata', () => {
    const preview = parseDraftPreview(
      {
        ...raw,
        createdAt: 'not a date',
        workouts: [
          { ...workout, exercises: [{ ...workout.exercises[0], exerciseTypeSnapshot: 'UNKNOWN' }] },
        ],
      },
      programId,
      id,
    )!;
    expect(preview.createdAt).toBeNull();
    expect(preview.exerciseTypes).toEqual({});
    render(<TrainerDraftPreview preview={preview} t={t} />);
    expect(screen.getByText('Exercise type: Not available')).toBeTruthy();
  });
  it('does not expose publication without the reviewed revision', () => {
    render(
      <TrainerDraftPreview preview={parseDraftPreview(raw, programId, id)!} t={t} allowPublish />,
    );
    expect(screen.queryByRole('button', { name: 'Publish version' })).toBeNull();
  });
});
