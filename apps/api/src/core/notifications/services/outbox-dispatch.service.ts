import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { NotificationWorkerMetricsRegistry } from '#common/http-metrics/notification-worker-metrics.registry';
import type { AppConfigService } from '#common/config/app-config.types';
import { OUTBOX_BATCH_LIMIT } from '../domain/outbox-dispatch.policy.js';
import { OutboxDispatchRepository } from '../repositories/outbox-dispatch.repository.js';

import { NotificationWorkerAdmissionService } from './notification-worker-admission.service.js';
import { WorkerDrain, type WorkerBatchOutcome } from './worker-drain.js';

@Injectable()
export class OutboxDispatchService implements OnModuleDestroy, BeforeApplicationShutdown {
  private readonly logger = new Logger(OutboxDispatchService.name);
  private readonly drain = new WorkerDrain(() =>
    this.logger.error('NOTIFICATION_WORKER_DRAIN_BUDGET_EXCEEDED'),
  );

  constructor(
    private readonly repository: OutboxDispatchRepository,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly admission: NotificationWorkerAdmissionService,
    @Optional() private readonly metrics?: NotificationWorkerMetricsRegistry,
  ) {}

  onModuleDestroy(): void {
    this.drain.stop();
  }

  beforeApplicationShutdown(): Promise<void> {
    // Every module's destruction phase has finished; no new worker admissions.
    // Prisma and MailModule close in the later onApplicationShutdown phase.
    return this.drain.wait();
  }

  @Cron('*/15 * * * * *', { waitForCompletion: true })
  dispatch(): Promise<void> {
    return this.drain.run(
      () => this.runBatch(),
      () => this.enabled(),
      (signal) => this.admission.acquire('outbox', signal),
    );
  }

  private enabled(): boolean {
    return this.config.get('NOTIFICATION_DISPATCH_ENABLED') === true;
  }

  getHealth() {
    return this.drain.snapshot(this.enabled());
  }

  private async runBatch(): Promise<WorkerBatchOutcome> {
    const counts = { processed: 0, skipped: 0, dead_letter: 0, lease_lost: 0, retry: 0 };
    try {
      for (let i = 0; i < OUTBOX_BATCH_LIMIT && !this.drain.isStopping; i++) {
        const claim = await this.repository.claim();
        if (!claim) break;
        if (claim.status === 'DEAD_LETTER') {
          counts.dead_letter++;
          continue;
        }
        try {
          counts[await this.repository.process(claim)]++;
        } catch {
          counts[await this.repository.retry(claim)]++;
        }
      }
      return 'completed';
    } catch {
      // Leases expire even when the DB is unavailable for the retry write.
      this.metrics?.batchFailed('outbox');
      this.logger.error('NOTIFICATION_DISPATCH_BATCH_FAILED');
      return 'failed';
    } finally {
      this.metrics?.recordOutbox(counts);
      if (Object.values(counts).some((count) => count > 0)) {
        this.logger.log({ event: 'NOTIFICATION_DISPATCH_BATCH', ...counts });
      }
    }
  }
}
