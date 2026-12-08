import {
  workerBatchOutcomes,
  workerNames,
  workerPhases,
  type WorkerHealthSnapshot,
  type WorkerLifecycleReader,
} from './notification-worker-lifecycle.types.js';

const prefix = 'gym_api_notification_worker_';
const observations = [
  [
    'last_started_timestamp_seconds',
    'Wall clock timestamp of last admitted batch start.',
    'lastStartedAtMs',
  ],
  [
    'last_finished_timestamp_seconds',
    'Wall clock timestamp of last admitted batch finish.',
    'lastFinishedAtMs',
  ],
  [
    'last_completed_timestamp_seconds',
    'Wall clock timestamp of last batch without a batch-level failure.',
    'lastCompletedAtMs',
  ],
  [
    'heartbeat_age_seconds',
    'Monotonic age since active batch start or most recent batch finish.',
    'heartbeatAgeMs',
  ],
  ['active_duration_seconds', 'Monotonic duration of currently active batch.', 'activeForMs'],
  [
    'last_batch_duration_seconds',
    'Monotonic duration of last finished batch.',
    'lastBatchDurationMs',
  ],
] as const;

function validate(snapshot: WorkerHealthSnapshot): void {
  if (
    typeof snapshot.enabled !== 'boolean' ||
    !workerPhases.includes(snapshot.phase) ||
    (snapshot.lastOutcome !== null && !workerBatchOutcomes.includes(snapshot.lastOutcome)) ||
    observations.some(([, , field]) => {
      const value = snapshot[field];
      return value !== null && (!Number.isFinite(value) || value < 0);
    }) ||
    [snapshot.completedBatches, snapshot.failedBatches].some(
      (value) => !Number.isSafeInteger(value) || value < 0,
    )
  ) {
    throw new Error('Invalid worker lifecycle snapshot');
  }
}

/** One synchronous, bounded read; no source means this process owns no workers.
 * Unknown observations are omitted, never replaced by zero. */
export function renderWorkerLifecycle(reader?: WorkerLifecycleReader): string {
  if (!reader) return '';
  const lines: string[] = [];
  const family = (suffix: string, help: string, type: 'gauge' | 'counter' = 'gauge') => {
    const metric = prefix + suffix;
    lines.push('# HELP ' + metric + ' ' + help, '# TYPE ' + metric + ' ' + type);
    return metric;
  };
  const sample = (
    metric: string,
    worker: (typeof workerNames)[number],
    value: number,
    extra = '',
  ) => lines.push(metric + '{worker="' + worker + '"' + extra + '} ' + value);
  const success = family(
    'lifecycle_snapshot_success',
    'Local lifecycle read succeeded (1) or failed (0).',
  );
  try {
    const snapshots = reader();
    for (const worker of workerNames) validate(snapshots[worker]);
    lines.push(success + ' 1');

    const enabled = family(
      'lifecycle_enabled',
      'Effective local worker configuration; not readiness.',
    );
    for (const worker of workerNames) sample(enabled, worker, Number(snapshots[worker].enabled));

    const phase = family('phase', 'Current local worker lifecycle state (one-hot).');
    for (const worker of workerNames) {
      for (const value of workerPhases) {
        sample(phase, worker, Number(snapshots[worker].phase === value), ',phase="' + value + '"');
      }
    }

    const outcome = family(
      'last_batch_outcome',
      'Most recent finished batch outcome (one-hot; omitted before first finish).',
    );
    for (const worker of workerNames) {
      if (snapshots[worker].lastOutcome === null) continue;
      for (const value of workerBatchOutcomes) {
        sample(
          outcome,
          worker,
          Number(snapshots[worker].lastOutcome === value),
          ',outcome="' + value + '"',
        );
      }
    }

    for (const [suffix, help, field] of observations) {
      const metric = family(suffix, help);
      for (const worker of workerNames) {
        const value = snapshots[worker][field];
        if (value !== null) sample(metric, worker, value / 1000);
      }
    }

    const batches = family(
      'batches_total',
      'Finished local batches by batch-level outcome; not delivery count.',
      'counter',
    );
    for (const worker of workerNames) {
      sample(batches, worker, snapshots[worker].completedBatches, ',outcome="completed"');
      sample(batches, worker, snapshots[worker].failedBatches, ',outcome="failed"');
    }
    return lines.join('\n') + '\n';
  } catch {
    // Discard partial lifecycle data. Existing queue and outcome metrics survive.
    return lines.slice(0, 2).join('\n') + '\n' + success + ' 0\n';
  }
}
