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
