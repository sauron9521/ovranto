'use client';

import { Button } from '@ovranto/ui-web';
import { useLocale } from 'next-intl';
import type { Locale } from '@ovranto/i18n';
import { getTrainerCopy } from '@/shared/i18n/copy';
import type { DraftSchedule } from '@/shared/lib/program-draft-schedule';
import type { DraftContent } from '@/shared/lib/program-draft-content';
import { reviewRecovery, type DraftRecovery } from '../lib/draft-recovery';
import { sameSchedule } from '../lib/draft-content-changes';

function Snapshot({
  schedule,
  label,
  title,
}: {
  schedule: DraftSchedule;
  label: string;
  title: string;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  return (
    <section className="min-w-0 space-y-2 rounded-lg border p-3">
      <h3 className="font-semibold">{label}</h3>
      <p className="font-medium break-words">{title}</p>
      <p className="text-sm">
        {t.programDayList}: {schedule.days.length}
      </p>
      {schedule.days.map((day) => (
        <details key={day.id} className="rounded border p-2">
          <summary className="cursor-pointer break-words">
            {t.programDayWeek} {day.weekNumber} · {t.programDayNumber} {day.dayNumber} · {day.title}
          </summary>
          {day.notes && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{day.notes}</p>}
          {day.exercises.map((ex) => (
            <div key={ex.id} className="mt-2 space-y-1 border-t pt-2">
              <p className="font-medium break-words">{ex.exerciseNameSnapshot}</p>
              {ex.notes && <p className="whitespace-pre-wrap break-words text-sm">{ex.notes}</p>}
              {ex.sets.map((set) => (
                <p key={set.id} className="text-xs break-words whitespace-pre-wrap">
                  {t.programExerciseSets} {set.setNumber} · {set.setType}
                  {set.plannedReps !== null && ' · ' + t.programSetReps + ': ' + set.plannedReps}
                  {set.plannedWeightKg !== null &&
                    ' · ' + t.programSetWeight + ': ' + set.plannedWeightKg}
                  {set.plannedDurationSeconds !== null &&
                    ' · ' + t.programSetDuration + ': ' + set.plannedDurationSeconds}
                  {set.plannedDistanceMeters !== null &&
                    ' · ' + t.programSetDistance + ': ' + set.plannedDistanceMeters}
                  {set.restSeconds !== null && ' · ' + t.programSetRest + ': ' + set.restSeconds}
                  {set.targetRpe !== null && ' · RPE: ' + set.targetRpe}
                  {set.targetRir !== null && ' · RIR: ' + set.targetRir}
                  {set.notes && ' · ' + set.notes}
                </p>
              ))}
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}

export function TrainerDraftRecoveryPanel({
  record,
  fresh,
  problem,
  onRestore,
  onDiscard,
}: {
  record: DraftRecovery;
  fresh: DraftContent;
  problem: boolean;
  onRestore: (working: DraftSchedule) => void;
  onDiscard: () => void;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const review = reviewRecovery(record, fresh);
  const canRestore = review.kind === 'restorable' || review.kind === 'merged';
  return (
    <section
      aria-labelledby="draft-recovery-title"
      className="space-y-4 rounded-xl border bg-card p-5"
    >
      <h1 id="draft-recovery-title" className="text-2xl font-semibold">
        {t.programRecoveryHeading}
      </h1>
      <p className="text-sm">
        {review.kind === 'already_saved'
          ? t.programRecoveryAlreadySaved
          : review.kind === 'restorable'
            ? t.programRecoveryReady
            : review.kind === 'merged'
              ? t.programRecoveryMerge
              : t.programRecoveryConflict}
      </p>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {t.programRecoveryProblem}
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <Snapshot schedule={record.working} label={t.programRecoveryLocal} title={record.title} />
        <Snapshot schedule={fresh.schedule} label={t.programRecoveryServer} title={fresh.title} />
      </div>
      {review.kind === 'merged' && !sameSchedule(review.working, record.working) && (
        <Snapshot schedule={review.working} label={t.programRecoveryMerged} title={fresh.title} />
      )}
      <div className="flex flex-wrap gap-2">
        {canRestore && (
          <Button type="button" size="touch" onClick={() => onRestore(review.working)}>
            {review.kind === 'merged' ? t.programRecoveryApplyMerge : t.programRecoveryRestore}
          </Button>
        )}
        <Button
          type="button"
          size="touch"
          variant="outline"
          onClick={() => {
            if (window.confirm(t.programBuilderDiscardConfirm)) onDiscard();
          }}
        >
          {t.programRecoveryDiscard}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t.programRecoveryNoWrite}</p>
    </section>
  );
}
