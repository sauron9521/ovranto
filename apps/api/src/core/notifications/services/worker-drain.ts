import type { WorkerPermit } from './notification-worker-admission.service.js';

import type {
  WorkerBatchOutcome,
  WorkerHealthSnapshot,
  WorkerPhase,
} from '#common/http-metrics/notification-worker-lifecycle.types';

export type { WorkerBatchOutcome } from '#common/http-metrics/notification-worker-lifecycle.types';

// Diagnostic threshold only, not a lease, cancellation or deployment deadline.
export const WORKER_DRAIN_BUDGET_MS = 30_000;

type Stamp = { at: number; monotonic: number };
type Clock = { now: () => number; monotonicNow: () => number };

/** One admitted batch per worker, with monotonic shutdown admission. */
export class WorkerDrain {
  private stopping = false;
  private readonly admissionCancellation = new AbortController();
  private active?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private activeSince?: Stamp;
  private lastStarted?: Stamp;
  private lastFinished?: Stamp;
  private lastCompleted?: Stamp;
  private lastOutcome?: WorkerBatchOutcome;
  private lastBatchDurationMs: number | null = null;
  private completedBatches = 0;
  private failedBatches = 0;

  constructor(
    private readonly onBudgetExceeded: () => void,
    private readonly clock: Clock = {
      now: () => Date.now(),
      monotonicNow: () => performance.now(),
    },
  ) {}

  get isStopping(): boolean {
    return this.stopping;
  }

  private stamp(): Stamp {
    return { at: this.clock.now(), monotonic: this.clock.monotonicNow() };
  }

  snapshot(enabled: boolean): WorkerHealthSnapshot {
    const active = this.activeSince;
    const phase: WorkerPhase = this.stopping
      ? active
        ? 'draining'
        : 'stopped'
      : active
        ? 'running'
        : !enabled
          ? 'disabled'
          : this.lastFinished
            ? 'idle'
            : 'awaiting-first-run';
    const now = this.clock.monotonicNow();
    const age = (stamp?: Stamp) => (stamp ? Math.max(0, Math.floor(now - stamp.monotonic)) : null);
    return {
      enabled,
      phase,
      lastStartedAtMs: this.lastStarted?.at ?? null,
      lastFinishedAtMs: this.lastFinished?.at ?? null,
      lastCompletedAtMs: this.lastCompleted?.at ?? null,
      lastOutcome: this.lastOutcome ?? null,
      heartbeatAgeMs: age(active ?? this.lastFinished),
      activeForMs: age(active),
      lastBatchDurationMs: this.lastBatchDurationMs,
      completedBatches: this.completedBatches,
      failedBatches: this.failedBatches,
    };
  }

  run(
    work: () => Promise<WorkerBatchOutcome | void>,
    isEnabled: () => boolean = () => true,
    acquire?: (signal: AbortSignal) => WorkerPermit | null | Promise<WorkerPermit | null>,
  ): Promise<void> {
    if (this.stopping) return Promise.resolve();
    if (this.active) return this.active;
    this.active = Promise.resolve()
      .then(async () => {
        if (this.stopping || !isEnabled()) return;
        const admission = acquire?.(this.admissionCancellation.signal);
        const permit = admission instanceof Promise ? await admission : admission;
        if (acquire && !permit) return;
        try {
          // Recheck after waiting; no claim or heartbeat before admission.
          if (this.stopping || !isEnabled()) return;
          const started = this.stamp();
          this.activeSince = this.lastStarted = started;
          try {
            // Completed means the batch returned without a batch-level failure.
            // It does not establish delivery, backlog clearance or dependency readiness.
            this.lastOutcome = (await work()) ?? 'completed';
          } catch (error) {
            this.lastOutcome = 'failed';
            throw error;
          } finally {
            this.lastFinished = this.stamp();
            this.lastBatchDurationMs = Math.max(
              0,
              Math.floor(this.lastFinished.monotonic - started.monotonic),
            );
            if (this.lastOutcome === 'completed') {
              this.lastCompleted = this.lastFinished;
              this.completedBatches++;
            } else {
              this.failedBatches++;
            }
            this.activeSince = undefined;
          }
        } finally {
          permit?.();
        }
      })
      .finally(() => {
        clearTimeout(this.timer);
        this.active = undefined;
      });
    return this.active;
  }

  stop(): void {
    if (this.stopping) return;
    this.stopping = true;
    this.admissionCancellation.abort();
    if (this.activeSince) {
      this.timer = setTimeout(this.onBudgetExceeded, WORKER_DRAIN_BUDGET_MS);
    }
  }

  wait(): Promise<void> {
    // Never turn a timeout into successful completion. The outer process
    // grace period is a separate deployment gate; persisted leases recover
    // abandoned operations if that external deadline terminates the process.
    return this.active ?? Promise.resolve();
  }
}
