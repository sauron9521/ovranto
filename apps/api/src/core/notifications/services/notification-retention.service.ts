import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import type { AppConfigService } from '#common/config/app-config.types';
import { NotificationRetentionRepository } from '../repositories/notification-retention.repository.js';

import { NotificationWorkerAdmissionService } from './notification-worker-admission.service.js';
import { WorkerDrain, type WorkerBatchOutcome } from './worker-drain.js';

@Injectable()
export class NotificationRetentionService implements OnModuleDestroy, BeforeApplicationShutdown {
  private readonly logger = new Logger(NotificationRetentionService.name);
  private readonly drain = new WorkerDrain(() =>
    this.logger.error('NOTIFICATION_WORKER_DRAIN_BUDGET_EXCEEDED'),
  );

  constructor(
    private readonly repository: NotificationRetentionRepository,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly admission: NotificationWorkerAdmissionService,
  ) {}

  onModuleDestroy(): void {
    this.drain.stop();
  }

  beforeApplicationShutdown(): Promise<void> {
    // Every module's destruction phase has finished; no new worker admissions.
    // Prisma and MailModule close in the later onApplicationShutdown phase.
    return this.drain.wait();
  }

  @Cron('0 */15 * * * *', { waitForCompletion: true })
  cleanup(): Promise<void> {
    const mode = this.config.get('NOTIFICATION_RETENTION_MODE');
    if (mode !== 'preview' && mode !== 'apply') return Promise.resolve();
    return this.drain.run(
      () => this.runBatch(mode),
      () => this.config.get('NOTIFICATION_RETENTION_MODE') === mode,
      (signal) => this.admission.acquire('retention', signal),
    );
  }

  getHealth() {
    const mode = this.config.get('NOTIFICATION_RETENTION_MODE');
    return this.drain.snapshot(mode === 'preview' || mode === 'apply');
  }

  private async runBatch(mode: 'preview' | 'apply'): Promise<WorkerBatchOutcome> {
    try {
      const result = await this.repository.run(mode);
      this.logger.log({ event: 'NOTIFICATION_RETENTION_BATCH', ...result });
      return 'completed';
    } catch {
      this.logger.error('NOTIFICATION_RETENTION_BATCH_FAILED');
      return 'failed';
    }
  }
}
