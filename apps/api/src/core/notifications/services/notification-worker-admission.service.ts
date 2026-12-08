import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { AppConfigService } from '#common/config/app-config.types';
import {
  workerNames,
  type WorkerLifecycleSnapshot,
} from '#common/http-metrics/notification-worker-lifecycle.types';

import type { AdmissionSnapshot } from '#common/http-metrics/notification-worker-admission.metrics';

type Worker = keyof WorkerLifecycleSnapshot;
const initialCounters = () => ({
  immediate: 0,
  waited: 0,
  cancelled: 0,
  grantedWaitMs: 0,
  cancelledWaitMs: 0,
});
export type WorkerPermit = () => void;
type Pending = {
  signal: AbortSignal;
  queuedAt: number;
  resolve: (permit: WorkerPermit | null) => void;
  cancel: () => void;
};

/** One bounded FIFO per process, never a queue of claimed database rows. */
@Injectable()
export class NotificationWorkerAdmissionService {
  private readonly limit: number;
  private readonly active = new Set<Worker>();
  private readonly pending = new Map<Worker, Pending>();
  private readonly counters = {
    outbox: initialCounters(),
    email: initialCounters(),
    retention: initialCounters(),
  };

  constructor(@Inject(ConfigService) config: AppConfigService) {
    this.limit = config.get('NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES') ?? 3;
    if (![1, 2, 3].includes(this.limit)) throw new Error('Invalid worker batch admission limit');
  }

  acquire(worker: Worker, signal: AbortSignal): WorkerPermit | null | Promise<WorkerPermit | null> {
    if (!workerNames.includes(worker)) throw new Error('Unknown worker batch admission');
    if (signal.aborted) return null;
    if (this.active.has(worker) || this.pending.has(worker)) {
      throw new Error('Duplicate worker batch admission');
    }
    if (this.active.size < this.limit && this.pending.size === 0) {
      this.counters[worker].immediate++;
      return this.grant(worker);
    }

    return new Promise<WorkerPermit | null>((resolve) => {
      const queuedAt = performance.now();
      const cancel = () => {
        if (!this.pending.delete(worker)) return;
        this.recordWait(worker, queuedAt, 'cancelled');
        signal.removeEventListener('abort', cancel);
        resolve(null);
      };
      this.pending.set(worker, { signal, queuedAt, resolve, cancel });
      signal.addEventListener('abort', cancel, { once: true });
    });
  }

  snapshot() {
    return { limit: this.limit, active: this.active.size, waiting: this.pending.size };
  }

  telemetry(): AdmissionSnapshot {
    const now = performance.now();
    const observation = (worker: Worker) => {
      const queuedAt = this.pending.get(worker)?.queuedAt;
      return {
        ...this.counters[worker],
        held: this.active.has(worker),
        pendingAgeMs: queuedAt === undefined ? null : Math.max(0, now - queuedAt),
      };
    };
    return {
      limit: this.limit,
      workers: {
        outbox: observation('outbox'),
        email: observation('email'),
        retention: observation('retention'),
      },
    };
  }

  private recordWait(worker: Worker, queuedAt: number, outcome: 'waited' | 'cancelled'): void {
    const counts = this.counters[worker];
    const elapsed = Math.max(0, performance.now() - queuedAt);
    counts[outcome]++;
    if (outcome === 'waited') counts.grantedWaitMs += elapsed;
    else counts.cancelledWaitMs += elapsed;
  }

  private grant(worker: Worker): WorkerPermit {
    this.active.add(worker);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active.delete(worker);
      this.admitNext();
    };
  }

  private admitNext(): void {
    for (const [worker, entry] of this.pending) {
      if (this.active.size >= this.limit) break;
      this.pending.delete(worker);
      entry.signal.removeEventListener('abort', entry.cancel);
      const aborted = entry.signal.aborted;
      this.recordWait(worker, entry.queuedAt, aborted ? 'cancelled' : 'waited');
      entry.resolve(aborted ? null : this.grant(worker));
    }
  }
}
