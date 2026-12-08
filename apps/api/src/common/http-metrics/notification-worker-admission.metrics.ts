import { workerNames } from './notification-worker-lifecycle.types.js';

export type AdmissionWorker = (typeof workerNames)[number];
export type AdmissionObservation = Readonly<{
  held: boolean;
  pendingAgeMs: number | null;
  immediate: number;
  waited: number;
  cancelled: number;
  grantedWaitMs: number;
  cancelledWaitMs: number;
}>;
export type AdmissionSnapshot = Readonly<{
  limit: number;
  workers: Readonly<Record<AdmissionWorker, AdmissionObservation>>;
}>;
export type AdmissionReader = () => AdmissionSnapshot;

const prefix = 'gym_api_notification_worker_admission_';

/** Independent local observation; never query the durable queue from here. */
export function renderWorkerAdmission(reader?: AdmissionReader): string {
  if (!reader) return '';
  const lines: string[] = [];
  const family = (suffix: string, help: string, type: 'gauge' | 'counter' = 'gauge') => {
    const name = prefix + suffix;
    lines.push('# HELP ' + name + ' ' + help, '# TYPE ' + name + ' ' + type);
    return name;
  };
  const sample = (name: string, value: number, labels = '') =>
    lines.push(name + labels + ' ' + value);
  const success = family(
    'snapshot_success',
    'Local admission observation succeeded (1) or failed (0).',
  );
  try {
    const snapshot = reader();
    if (![1, 2, 3].includes(snapshot.limit)) throw new Error('Invalid admission snapshot');
    let active = 0;
    let waiting = 0;
    for (const worker of workerNames) {
      const w = snapshot.workers[worker];
      if (
        typeof w.held !== 'boolean' ||
        (w.pendingAgeMs !== null &&
          (!Number.isFinite(w.pendingAgeMs) || w.pendingAgeMs < 0 || w.held)) ||
        [w.immediate, w.waited, w.cancelled].some((v) => !Number.isSafeInteger(v) || v < 0) ||
        [w.grantedWaitMs, w.cancelledWaitMs].some((v) => !Number.isFinite(v) || v < 0)
      )
        throw new Error('Invalid admission observation');
      active += Number(w.held);
      waiting += Number(w.pendingAgeMs !== null);
    }
    if (active > snapshot.limit || (waiting > 0 && active !== snapshot.limit))
      throw new Error('Invalid admission capacity');
    sample(success, 1);
    sample(family('limit', 'Configured local batch permit limit.'), snapshot.limit);
    sample(family('active', 'Number of held local batch permits.'), active);
    sample(
      family('waiting', 'Number of local invocations awaiting a permit; not durable queue depth.'),
      waiting,
    );
    sample(
      family('saturated', 'All local batch permits held (1) or not (0).'),
      Number(active === snapshot.limit),
    );
    const held = family('permit_held', 'Worker currently holds a batch permit.');
    for (const worker of workerNames)
      sample(held, Number(snapshot.workers[worker].held), '{worker="' + worker + '"}');
    const pending = family(
      'pending_age_seconds',
      'Monotonic age of a currently waiting invocation; absent when not waiting.',
    );
    for (const worker of workerNames) {
      const age = snapshot.workers[worker].pendingAgeMs;
      if (age !== null) sample(pending, age / 1000, '{worker="' + worker + '"}');
    }
    const requests = family(
      'requests_total',
      'Local permit decisions by outcome; not job or delivery counts.',
      'counter',
    );
    for (const worker of workerNames) {
      for (const outcome of ['immediate', 'waited', 'cancelled'] as const) {
        sample(
          requests,
          snapshot.workers[worker][outcome],
          '{worker="' + worker + '",outcome="' + outcome + '"}',
        );
      }
    }
    const wait = family(
      'wait_seconds_total',
      'Cumulative monotonic wait of settled queued invocations by outcome.',
      'counter',
    );
    for (const worker of workerNames) {
      const w = snapshot.workers[worker];
      sample(wait, w.grantedWaitMs / 1000, '{worker="' + worker + '",outcome="waited"}');
      sample(wait, w.cancelledWaitMs / 1000, '{worker="' + worker + '",outcome="cancelled"}');
    }
    return lines.join('\n') + '\n';
  } catch {
    return lines.slice(0, 2).join('\n') + '\n' + success + ' 0\n';
  }
}
