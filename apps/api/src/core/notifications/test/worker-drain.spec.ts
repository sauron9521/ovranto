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
