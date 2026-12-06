import type { Locale } from '@ovranto/i18n';
import { formatProgramTimestamp } from '@/shared/lib/program-display-metadata';
import { isDraftRevision } from '@/shared/lib/program-draft-content';
import { Button } from '@ovranto/ui-web';
import { getTrainerCopy } from '@/shared/i18n/copy';
import { summarizeDraftPreview, type DraftPreview } from '@/shared/lib/program-draft-preview';
import { setNumberFields, type DraftSet } from '@/shared/lib/program-draft-set';

import { TrainerProgramLifecycle } from './trainer-program-lifecycle';

import { programAssignmentHref } from '@/shared/lib/program-assignment-path';

type Copy = ReturnType<typeof getTrainerCopy>;

function PreviewSet({ set, t }: { set: DraftSet; t: Copy }) {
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
    <li className="space-y-2 rounded-md border border-border p-3">
      <p className="font-medium">
        {t.programSetSingle} {set.setNumber} · {types[set.setType]}
      </p>
      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 break-words">
        {setNumberFields
          .filter((field) => set[field] !== null)
          .map((field) => (
            <div key={field}>
              <dt className="text-muted-foreground">{labels[field]}</dt>
              <dd>{set[field]}</dd>
            </div>
          ))}
      </dl>
      {set.notes && <p className="break-words whitespace-pre-wrap">{set.notes}</p>}
    </li>
  );
}

export function TrainerDraftPreview({
  preview,
  t,
  locale = 'en',
  revision = null,
  published = false,
  archived = false,
  allowPublish = false,
  allowAssign = false,
}: {
  preview: DraftPreview;
  t: Copy;
  locale?: Locale;
  revision?: string | null;
  published?: boolean;
  archived?: boolean;
  allowPublish?: boolean;
  allowAssign?: boolean;
}) {
  const exerciseTypes = {
    STRENGTH: t.programExerciseStrength,
    CARDIO: t.programExerciseCardio,
    MOBILITY: t.programExerciseMobility,
    PLYOMETRIC: t.programExercisePlyometric,
    OTHER: t.programExerciseOther,
  };
  const { weeks, counts, issues } = summarizeDraftPreview(preview);
  const detailHref = '/workspace/programs/' + encodeURIComponent(preview.programId);
  return (
    <section className="max-w-4xl space-y-6" aria-labelledby="preview-title">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="touch">
          <a href={detailHref}>{t.programDayBack}</a>
        </Button>
        {!published && !archived && (
          <>
            <Button asChild variant="outline" size="touch">
              <a href={detailHref + '/settings'}>{t.programSettingsHeading}</a>
            </Button>
            <Button asChild size="touch">
              <a href={detailHref + '/edit'}>{t.programEditSchedule}</a>
            </Button>
          </>
        )}
        {published && (
          <Button asChild variant="outline" size="touch">
            <a href={detailHref + '/versions'}>{t.programHistoryHeading}</a>
          </Button>
        )}
      </div>
      {published && !archived && allowAssign && (
        <Button asChild size="touch">
          <a href={programAssignmentHref(preview.programId, preview.id)}>
            {t.programAssignChooseClient}
          </a>
        </Button>
      )}
      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">
          {published
            ? t.programHistorySnapshot
            : archived
              ? t.programArchivedDraftHeading
              : t.programPreviewHeading}{' '}
          · {t.clientAssignmentVersion}: {preview.version} ·{' '}
          {published ? t.programStatusPublished : t.programStatusDraft}
        </p>
        <h1 id="preview-title" className="text-3xl font-semibold break-words">
          {preview.title}
        </h1>
        <p className="break-words whitespace-pre-wrap">
          {preview.description || t.programLibraryNoDescription}
        </p>
        <p className="text-sm">
          {t.programDurationWeeks}: {preview.durationWeeks ?? t.programPreviewUnspecified}
        </p>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {(
            [
              [t.programCreatedAt, preview.createdAt],
              [t.programUpdatedAt, preview.updatedAt],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd>
                {value ? (
                  <time dateTime={value}>{formatProgramTimestamp(value, locale)}</time>
                ) : (
                  t.programMetadataUnavailable
                )}
              </dd>
            </div>
          ))}
        </dl>
      </header>
      <dl aria-label={t.programPreviewSummary} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            [t.programPreviewWeeks, counts.weeks],
            [t.programPreviewDays, counts.days],
            [t.programPreviewExercises, counts.exercises],
            [t.programPreviewSets, counts.sets],
          ] as const
        ).map(([label, count]) => (
          <div key={label} className="rounded-lg border p-3">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold">{count}</dd>
          </div>
        ))}
      </dl>
      {!published && !archived && (
        <section
          className="space-y-3 rounded-xl border border-border bg-card p-4"
          aria-labelledby="preview-validation-title"
        >
          <h2 id="preview-validation-title" className="text-xl font-semibold">
            {t.programPreviewValidation}
          </h2>
          <p className="font-medium">
            {issues.length
              ? t.programPreviewIssues + ': ' + issues.length
              : t.programPreviewStructureValid}
          </p>
          <p className="text-sm text-muted-foreground">{t.programPreviewAdvisory}</p>
          {issues.length > 0 && (
            <ul className="space-y-2 text-sm" aria-label={t.programPreviewIssues}>
              {issues.map((issue) => {
                if (issue.code === 'EMPTY_PROGRAM')
                  return <li key={issue.code}>{t.programPreviewEmptyProgram}</li>;
                const day = preview.days[issue.workoutIndex]!;
                const label =
                  t.programDayWeek +
                  ' ' +
                  day.weekNumber +
                  ' · ' +
                  t.programDayNumber +
                  ' ' +
                  day.dayNumber +
                  ' — ' +
                  day.title;
                const exercise =
                  issue.code === 'EMPTY_EXERCISE' ? day.exercises[issue.exerciseIndex]! : null;
                return (
                  <li
                    key={issue.code + ':' + day.id + ':' + (exercise?.id ?? '')}
                    className="break-words"
                  >
                    <a className="underline underline-offset-4" href={'#preview-day-' + day.id}>
                      {label}
                    </a>
                    {' — '}
                    {issue.code === 'EMPTY_WORKOUT'
                      ? t.programPreviewEmptyWorkout
                      : issue.code === 'WORKOUT_OUTSIDE_DURATION'
                        ? t.programPreviewOutsideDuration
                        : exercise?.exerciseNameSnapshot + ' — ' + t.programPreviewEmptyExercise}
                  </li>
                );
              })}
            </ul>
          )}
          {allowPublish && issues.length === 0 && isDraftRevision(revision) && (
            <TrainerProgramLifecycle
              intent={{
                kind: 'publish',
                expectedRevision: revision,
                programId: preview.programId,
                versionId: preview.id,
                version: preview.version,
              }}
              t={t}
            />
          )}
        </section>
      )}
      {published && <p className="text-sm text-muted-foreground">{t.programHistoryImmutable}</p>}
      {archived && <p className="text-sm text-muted-foreground">{t.programArchivedDraftHint}</p>}
      {weeks.length === 0 && <p>{t.programDayEmpty}</p>}
      {weeks.map((week) => (
        <section
          key={week.number}
          aria-labelledby={'preview-week-' + week.number}
          className="space-y-3"
        >
          <h2 id={'preview-week-' + week.number} className="text-xl font-semibold">
            {t.programDayWeek} {week.number}
          </h2>
          {week.days.map((day) => (
            <article
              id={'preview-day-' + day.id}
              key={day.id}
              aria-labelledby={'preview-day-title-' + day.id}
              className="space-y-4 rounded-xl border bg-card p-4"
            >
              <h3 id={'preview-day-title-' + day.id} className="text-lg font-semibold break-words">
                {t.programDayNumber} {day.dayNumber} · {day.title}
              </h3>
              {day.notes && <p className="break-words whitespace-pre-wrap">{day.notes}</p>}
              {day.exercises.length === 0 ? (
                <p className="text-muted-foreground">{t.programPreviewEmptyWorkout}</p>
              ) : (
                <ol className="space-y-4">
                  {day.exercises.map((exercise, index) => (
                    <li key={exercise.id} className="space-y-2">
                      <h4 className="font-semibold break-words">
                        {index + 1}. {exercise.exerciseNameSnapshot}
                      </h4>
                      <p className="text-sm text-muted-foreground">
                        {t.programExerciseType}:{' '}
                        {preview.exerciseTypes[exercise.id]
                          ? exerciseTypes[preview.exerciseTypes[exercise.id]!]
                          : t.programMetadataUnavailable}
                      </p>
                      {exercise.notes && (
                        <p className="break-words whitespace-pre-wrap">{exercise.notes}</p>
                      )}
                      {exercise.sets.length === 0 ? (
                        <p className="text-sm text-muted-foreground">{t.programSetEmpty}</p>
                      ) : (
                        <ol className="space-y-2">
                          {exercise.sets.map((set) => (
                            <PreviewSet key={set.id} set={set} t={t} />
                          ))}
                        </ol>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </article>
          ))}
        </section>
      ))}
    </section>
  );
}
