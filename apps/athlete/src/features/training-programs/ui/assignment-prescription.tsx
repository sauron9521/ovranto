import type { PreviewDay, PreviewSet } from '../api/assignment-preview';
import type { AssignmentCopy } from './assignment-copy';

function Notes({ value, t }: { value: string | null; t: AssignmentCopy }) {
  return value ? (
    <p className="whitespace-pre-wrap border-l-2 border-primary pl-3 text-sm">
      <span className="font-semibold">{t.notes}: </span>
      {value}
    </p>
  ) : null;
}

function targets(set: PreviewSet, t: AssignmentCopy) {
  return [
    set.plannedReps !== null && set.plannedReps + ' ' + t.reps,
    set.plannedWeightKg !== null && set.plannedWeightKg + ' ' + t.kg,
    set.plannedDurationSeconds !== null && set.plannedDurationSeconds + ' ' + t.sec,
    set.plannedDistanceMeters !== null && set.plannedDistanceMeters + ' ' + t.metres,
    set.targetRpe !== null && 'RPE ' + set.targetRpe,
    set.targetRir !== null && 'RIR ' + set.targetRir,
    set.restSeconds !== null && t.rest + ' ' + set.restSeconds + ' ' + t.sec,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function AssignmentPrescription({ day, t }: { day: PreviewDay; t: AssignmentCopy }) {
  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <Notes value={day.notes} t={t} />
      {!day.exercises.length && <p>{t.noExercises}</p>}
      {day.exercises.map((ex) => (
        <section key={ex.id} className="space-y-2">
          <h4 className="font-semibold">{ex.exerciseNameSnapshot}</h4>
          <Notes value={ex.notes} t={t} />
          {!ex.sets.length && <p>{t.noSets}</p>}
          <ol className="divide-y rounded-lg bg-muted/50 px-3">
            {ex.sets.map((set) => (
              <li key={set.id} className="space-y-1 py-3 text-sm">
                <p className="text-muted-foreground">
                  {t.set} {set.setNumber} · {t.types[set.setType]}
                </p>
                <p className="font-medium tabular-nums">{targets(set, t)}</p>
                <Notes value={set.notes} t={t} />
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
