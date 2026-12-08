import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '#common/config/env.schema';
import { NotificationWorkerAdmissionService } from '../services/notification-worker-admission.service.js';
import { WorkerDrain, WORKER_DRAIN_BUDGET_MS } from '../services/worker-drain.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('WorkerDrain', () => {
  afterEach(() => vi.useRealTimers());

  it('waits for one active batch and rejects overlapping or later admissions', async () => {
    const gate = deferred();
    const drain = new WorkerDrain(vi.fn());
    const work = vi.fn(() => gate.promise);
    const batch = drain.run(work);
    await Promise.resolve();
    expect(drain.run(work)).toBe(batch);
    drain.stop();
    drain.stop();
    const close = drain.wait();
    const finished = vi.fn();
    void close.then(finished);
    await drain.run(work);
    expect(work).toHaveBeenCalledOnce();
    expect(finished).not.toHaveBeenCalled();
    gate.resolve();
    await close;
    expect(finished).toHaveBeenCalledOnce();
    await drain.run(work);
    expect(work).toHaveBeenCalledOnce();
  });

  it('prevents queued work from starting if shutdown wins admission', async () => {
    const drain = new WorkerDrain(vi.fn());
    const work = vi.fn(async () => {});
    const batch = drain.run(work);
    drain.stop();
    await drain.wait();
    await batch;
    expect(work).not.toHaveBeenCalled();
  });

  it('reports the deadline once but continues to await unsettled work', async () => {
    vi.useFakeTimers();
    const exceeded = vi.fn();
    const drain = new WorkerDrain(exceeded);
    const gate = deferred();
    const batch = drain.run(() => gate.promise);
    await Promise.resolve();
    drain.stop();
    drain.stop();
    const finished = vi.fn();
    const close = drain.wait().then(finished);
    await vi.advanceTimersByTimeAsync(WORKER_DRAIN_BUDGET_MS * 2);
    expect(exceeded).toHaveBeenCalledOnce();
    expect(finished).not.toHaveBeenCalled();
    expect(drain.isStopping).toBe(true);
    const later = vi.fn(async () => {});
    await drain.run(later);
    expect(later).not.toHaveBeenCalled();
    gate.resolve();
    await batch;
    await close;
    expect(finished).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears the diagnostic deadline on successful drain', async () => {
    vi.useFakeTimers();
    const exceeded = vi.fn();
    const drain = new WorkerDrain(exceeded);
    const gate = deferred();
    const batch = drain.run(() => gate.promise);
    await Promise.resolve();
    drain.stop();
    gate.resolve();
    await batch;
    await drain.wait();
    expect(vi.getTimerCount()).toBe(0);
    expect(exceeded).not.toHaveBeenCalled();
  });
});

describe('WorkerDrain health observations', () => {
  it('tracks real admitted work, no-op polls, and monotonic freshness without false readiness', async () => {
    let wall = 1000;
    let monotonic = 100;
    const clock = { now: () => wall, monotonicNow: () => monotonic };
    const drain = new WorkerDrain(vi.fn(), clock);
    const gate = deferred();
    const work = vi.fn(() => gate.promise);

    expect(drain.snapshot(true)).toEqual({
      enabled: true,
      phase: 'awaiting-first-run',
      lastStartedAtMs: null,
      lastFinishedAtMs: null,
      lastCompletedAtMs: null,
      lastOutcome: null,
      heartbeatAgeMs: null,
      activeForMs: null,
      lastBatchDurationMs: null,
      completedBatches: 0,
      failedBatches: 0,
    });
    await drain.run(work, () => false);
    expect(work).not.toHaveBeenCalled();
    expect(drain.snapshot(false)).toMatchObject({ phase: 'disabled', heartbeatAgeMs: null });

    const batch = drain.run(work);
    await Promise.resolve();
    expect(drain.snapshot(true)).toMatchObject({
      phase: 'running',
      lastStartedAtMs: 1000,
      heartbeatAgeMs: 0,
      activeForMs: 0,
    });
    wall = 500; // Backward civil clock adjustment must not hide a stalled batch.
    monotonic = 250;
    expect(drain.run(work)).toBe(batch);
    expect(drain.snapshot(true)).toMatchObject({
      phase: 'running',
      lastStartedAtMs: 1000,
      heartbeatAgeMs: 150,
      activeForMs: 150,
    });
    gate.resolve();
    await batch;
    monotonic = 300;
    expect(drain.snapshot(true)).toMatchObject({
      phase: 'idle',
      lastFinishedAtMs: 500,
      lastCompletedAtMs: 500,
      lastOutcome: 'completed',
      heartbeatAgeMs: 50,
      activeForMs: null,
      lastBatchDurationMs: 150,
      completedBatches: 1,
      failedBatches: 0,
    });
    expect(work).toHaveBeenCalledOnce();
    wall = 600;
    await drain.run(async () => 'failed');
    expect(drain.snapshot(true)).toMatchObject({
      lastOutcome: 'failed',
      lastFinishedAtMs: 600,
      lastCompletedAtMs: 500,
      completedBatches: 1,
      failedBatches: 1,
    });
    drain.stop();
    expect(drain.snapshot(true).phase).toBe('stopped');
  });

  it('reports a drain in progress without inventing additional heartbeats', async () => {
    const gate = deferred();
    const drain = new WorkerDrain(vi.fn());
    const batch = drain.run(() => gate.promise);
    await Promise.resolve();
    const before = drain.snapshot(true);
    drain.stop();
    await drain.run(vi.fn(async () => {}));
    expect(drain.snapshot(true)).toMatchObject({
      phase: 'draining',
      lastStartedAtMs: before.lastStartedAtMs,
      lastFinishedAtMs: null,
    });
    gate.resolve();
    await batch;
    await drain.wait();
    expect(drain.snapshot(true)).toMatchObject({ phase: 'stopped', lastOutcome: 'completed' });
  });

  it('records an unexpected rejection as failed, without retaining error details', async () => {
    const drain = new WorkerDrain(vi.fn());
    await expect(
      drain.run(async () => {
        throw new Error('private payload');
      }),
    ).rejects.toThrow('private payload');
    const snapshot = drain.snapshot(true);
    expect(snapshot).toMatchObject({
      phase: 'idle',
      lastOutcome: 'failed',
      lastCompletedAtMs: null,
    });
    expect(JSON.stringify(snapshot)).not.toContain('private payload');
  });

  it('does not record an invocation cancelled before admission', async () => {
    const drain = new WorkerDrain(vi.fn());
    const work = vi.fn(async () => {});
    const batch = drain.run(work);
    drain.stop();
    await batch;
    expect(work).not.toHaveBeenCalled();
    expect(drain.snapshot(true)).toMatchObject({ phase: 'stopped', heartbeatAgeMs: null });
  });
});

describe('WorkerDrain shared admission', () => {
  it('rechecks shutdown after a queued permit has been granted but before work starts', async () => {
    const budget = new NotificationWorkerAdmissionService(
      new ConfigService<AppEnv, true>({ NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: 1 }),
    );
    const held = await budget.acquire('email', new AbortController().signal);
    const drain = new WorkerDrain(vi.fn());
    const work = vi.fn(async () => {});
    const batch = drain.run(
      work,
      () => true,
      (signal) => budget.acquire('outbox', signal),
    );
    await Promise.resolve();
    expect(budget.snapshot().waiting).toBe(1);
    held!(); // The permit is transferred synchronously, work is still queued as a microtask.
    drain.stop();
    await batch;
    expect(work).not.toHaveBeenCalled();
    expect(drain.snapshot(true)).toMatchObject({
      phase: 'stopped',
      heartbeatAgeMs: null,
      completedBatches: 0,
    });
    expect(budget.snapshot()).toEqual({ limit: 1, active: 0, waiting: 0 });
  });

  it('rechecks enablement after waiting and releases the unused permit', async () => {
    const budget = new NotificationWorkerAdmissionService(
      new ConfigService<AppEnv, true>({ NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: 1 }),
    );
    const held = await budget.acquire('email', new AbortController().signal);
    const drain = new WorkerDrain(vi.fn());
    const work = vi.fn(async () => {});
    let enabled = true;
    const batch = drain.run(
      work,
      () => enabled,
      (signal) => budget.acquire('outbox', signal),
    );
    await Promise.resolve();
    enabled = false;
    held!();
    await batch;
    expect(work).not.toHaveBeenCalled();
    expect(drain.snapshot(false)).toMatchObject({
      phase: 'disabled',
      heartbeatAgeMs: null,
      completedBatches: 0,
    });
    expect(budget.snapshot()).toEqual({ limit: 1, active: 0, waiting: 0 });
  });

  it('releases the permit on unexpected rejection without advancing another heartbeat before admission', async () => {
    const budget = new NotificationWorkerAdmissionService(
      new ConfigService<AppEnv, true>({ NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: 1 }),
    );
    const drain = new WorkerDrain(vi.fn());
    const failed = drain.run(
      async () => {
        throw new Error('fixture');
      },
      () => true,
      (signal) => budget.acquire('outbox', signal),
    );
    await expect(failed).rejects.toThrow('fixture');
    expect(drain.snapshot(true).failedBatches).toBe(1);
    expect(budget.snapshot()).toEqual({ limit: 1, active: 0, waiting: 0 });
  });
});
