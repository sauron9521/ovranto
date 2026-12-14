import type { WorkoutDetails } from '@/features/workouts/details';

type Exercise = WorkoutDetails['exercises'][number];
type WorkoutSet = Exercise['sets'][number];
type Reading = number | string | null;
type Pair = { plan: number; result: number };

function numberOf(value: Reading) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function pair(target: Reading, actual: Reading): Pair | null {
  const plan = numberOf(target);
  const result = numberOf(actual);
  return plan === null || result === null ? null : { plan, result };
}

// All supported API measurements have at most two decimal places. Sum and
// subtract integer hundredths so 0.1 + 0.2 and 0.3 produce the same result.
const hundredths = (n: number) => Math.round(n * 100);
function difference({ plan, result }: Pair) {
  return (hundredths(result) - hundredths(plan)) / 100;
}

function measurements(set: WorkoutSet) {
  return {
    reps: pair(set.plannedReps, set.actualReps),
    weight: pair(set.plannedWeightKg, set.actualWeightKg),
    duration: pair(set.plannedDurationSeconds, set.actualDurationSeconds),
    distance: pair(set.plannedDistanceMeters, set.actualDistanceMeters),
    rpe: pair(set.targetRpe, set.rpe),
    rir: pair(set.targetRir, set.rir),
  };
}

export function setDifferences(set: WorkoutSet) {
  if (set.status !== 'COMPLETED') return [];
  return Object.entries(measurements(set)).flatMap(([metric, values]) =>
    values ? [{ metric, delta: difference(values) }] : [],
  );
}

const totalMetrics = ['reps', 'volume', 'duration', 'distance'] as const;
type TotalMetric = (typeof totalMetrics)[number];

export function workoutTotals(exercises: readonly Exercise[]) {
  const totals = new Map<TotalMetric, Pair & { count: number }>();
  function add(metric: TotalMetric, values: Pair | null) {
    if (!values) return;
    const sum = totals.get(metric) ?? { plan: 0, result: 0, count: 0 };
    sum.plan += hundredths(values.plan);
    sum.result += hundredths(values.result);
    sum.count++;
    totals.set(metric, sum);
  }

  for (const exercise of exercises) {
    for (const set of exercise.sets) {
      if (set.status !== 'COMPLETED') continue;
      const { reps, weight, duration, distance } = measurements(set);
      add('reps', reps);
      add('duration', duration);
      add('distance', distance);
      // Match strength analytics, using the same eligible sets on both sides.
      if (exercise.exerciseTypeSnapshot === 'STRENGTH' && reps && weight) {
        add('volume', { plan: reps.plan * weight.plan, result: reps.result * weight.result });
      }
    }
  }
  return totalMetrics.flatMap((metric) => {
    const sum = totals.get(metric);
    if (!sum) return [];
    return [
      {
        metric,
        count: sum.count,
        plan: sum.plan / 100,
        result: sum.result / 100,
        delta: (sum.result - sum.plan) / 100,
      },
    ];
  });
}
