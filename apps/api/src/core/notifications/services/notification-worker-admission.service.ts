import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { AppConfigService } from '#common/config/app-config.types';
import {
  workerNames,
  type WorkerLifecycleSnapshot,
} from '#common/http-metrics/notification-worker-lifecycle.types';

type Worker = keyof WorkerLifecycleSnapshot;
export type WorkerPermit = () => void;
type Pending = {
  signal: AbortSignal;
  resolve: (permit: WorkerPermit | null) => void;
  cancel: () => void;
};

/** One bounded FIFO per process, never a queue of claimed database rows. */
@Injectable()
export class NotificationWorkerAdmissionService {
  private readonly limit: number;
  private readonly active = new Set<Worker>();
  private readonly pending = new Map<Worker, Pending>();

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
    if (this.active.size < this.limit && this.pending.size === 0) return this.grant(worker);

    return new Promise<WorkerPermit | null>((resolve) => {
      const cancel = () => {
        this.pending.delete(worker);
        signal.removeEventListener('abort', cancel);
        resolve(null);
      };
      this.pending.set(worker, { signal, resolve, cancel });
      signal.addEventListener('abort', cancel, { once: true });
    });
  }

  snapshot() {
    return { limit: this.limit, active: this.active.size, waiting: this.pending.size };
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
      entry.resolve(entry.signal.aborted ? null : this.grant(worker));
    }
  }
}
