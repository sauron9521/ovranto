// Diagnostic threshold only, not a lease, cancellation or deployment deadline.
export const WORKER_DRAIN_BUDGET_MS = 30_000;

/** One admitted batch per worker, with monotonic shutdown admission. */
export class WorkerDrain {
  private stopping = false;
  private active?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly onBudgetExceeded: () => void) {}

  get isStopping(): boolean {
    return this.stopping;
  }

  run(work: () => Promise<void>): Promise<void> {
    if (this.stopping) return Promise.resolve();
    if (this.active) return this.active;
    this.active = Promise.resolve()
      .then(async () => {
        if (!this.stopping) await work();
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
    if (this.active) {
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
