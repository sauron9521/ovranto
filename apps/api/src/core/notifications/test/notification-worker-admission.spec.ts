import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '#common/config/env.schema';

import { NotificationWorkerAdmissionService } from '../services/notification-worker-admission.service.js';

const fixture = (limit?: number) =>
  new NotificationWorkerAdmissionService(
    new ConfigService<AppEnv, true>({ NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: limit }),
  );

describe('NotificationWorkerAdmissionService', () => {
  it('keeps all three workers independent by default and rejects duplicate permits', async () => {
    const budget = fixture();
    const signal = new AbortController().signal;
    const outbox = await budget.acquire('outbox', signal);
    const email = await budget.acquire('email', signal);
    const retention = await budget.acquire('retention', signal);
    expect(budget.snapshot()).toEqual({ limit: 3, active: 3, waiting: 0 });
    expect(() => budget.acquire('outbox', signal)).toThrow('Duplicate worker batch admission');
    expect(() => budget.acquire('other' as never, signal)).toThrow(
      'Unknown worker batch admission',
    );
    outbox!();
    outbox!();
    email!();
    retention!();
    expect(budget.snapshot()).toEqual({ limit: 3, active: 0, waiting: 0 });
  });

  it('bounds active batches, admits FIFO, and prevents a new tick jumping the line', async () => {
    const budget = fixture(1);
    const signal = new AbortController().signal;
    const outbox = await budget.acquire('outbox', signal);
    const email = budget.acquire('email', signal);
    const retention = budget.acquire('retention', signal);
    expect(budget.snapshot()).toEqual({ limit: 1, active: 1, waiting: 2 });
    expect(() => budget.acquire('email', signal)).toThrow('Duplicate worker batch admission');
    outbox!();
    const first = await email;
    const nextOutbox = budget.acquire('outbox', signal);
    expect(budget.snapshot()).toEqual({ limit: 1, active: 1, waiting: 2 });
    first!();
    const second = await retention;
    expect(budget.snapshot()).toEqual({ limit: 1, active: 1, waiting: 1 });
    second!();
    const third = await nextOutbox;
    third!();
    expect(budget.snapshot()).toEqual({ limit: 1, active: 0, waiting: 0 });
  });

  it('cancels pending admission without cancelling an active permit', async () => {
    const budget = fixture(2);
    const a = new AbortController();
    const b = new AbortController();
    const c = new AbortController();
    const outbox = await budget.acquire('outbox', a.signal);
    const email = await budget.acquire('email', b.signal);
    const retention = budget.acquire('retention', c.signal);
    expect(budget.snapshot()).toEqual({ limit: 2, active: 2, waiting: 1 });
    c.abort();
    a.abort();
    expect(await retention).toBeNull();
    expect(budget.acquire('retention', c.signal)).toBeNull();
    expect(budget.snapshot()).toEqual({ limit: 2, active: 2, waiting: 0 });
    outbox!();
    email!();
    expect(budget.snapshot()).toEqual({ limit: 2, active: 0, waiting: 0 });
  });

  it.each([0, 4, 1.5, NaN, Infinity])('rejects invalid direct configuration %s', (limit) => {
    expect(() => fixture(limit)).toThrow('Invalid worker batch admission limit');
  });
});

describe('Worker admission telemetry', () => {
  afterEach(() => vi.restoreAllMocks());
  it('observes actual wait, grant and cancellation once, with no fabricated completion', async () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const admission = fixture(1);
    const a = new AbortController();
    const b = new AbortController();
    const c = new AbortController();
    const first = await admission.acquire('outbox', a.signal);
    const second = admission.acquire('email', b.signal);
    now = 1200;
    const third = admission.acquire('retention', c.signal);
    now = 1500;
    const waiting = admission.telemetry();
    expect(waiting.workers.email).toMatchObject({ pendingAgeMs: 500, waited: 0 });
    expect(waiting.workers.retention.pendingAgeMs).toBe(300);
    c.abort();
    c.abort();
    expect(await third).toBeNull();
    expect(admission.telemetry().workers.retention).toMatchObject({
      pendingAgeMs: null,
      cancelled: 1,
      cancelledWaitMs: 300,
    });
    now = 1750;
    first!();
    first!();
    const permit = await second;
    expect(admission.telemetry().workers.email).toMatchObject({
      held: true,
      pendingAgeMs: null,
      waited: 1,
      grantedWaitMs: 750,
    });
    expect(waiting.workers.email.pendingAgeMs).toBe(500);
    expect(admission.telemetry().workers.outbox.immediate).toBe(1);
    b.abort();
    permit!();
    expect(admission.snapshot()).toEqual({ limit: 1, active: 0, waiting: 0 });
    expect(admission.telemetry().workers.email.cancelled).toBe(0);
    expect(admission.acquire('retention', c.signal)).toBeNull();
    expect(admission.telemetry().workers.retention.cancelled).toBe(1);
  });
});
