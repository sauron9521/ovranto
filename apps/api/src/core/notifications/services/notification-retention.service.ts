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

import { WorkerDrain } from './worker-drain.js';

@Injectable()
export class NotificationRetentionService implements OnModuleDestroy, BeforeApplicationShutdown {
  private readonly logger = new Logger(NotificationRetentionService.name);
  private readonly drain = new WorkerDrain(() =>
    this.logger.error('NOTIFICATION_WORKER_DRAIN_BUDGET_EXCEEDED'),
  );

  constructor(
    private readonly repository: NotificationRetentionRepository,
    @Inject(ConfigService) private readonly config: AppConfigService,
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
    return this.drain.run(() => this.runBatch());
  }

  private async runBatch(): Promise<void> {
    const mode = this.config.get('NOTIFICATION_RETENTION_MODE');
    if (this.drain.isStopping || (mode !== 'preview' && mode !== 'apply')) return;
    try {
      const result = await this.repository.run(mode);
      this.logger.log({ event: 'NOTIFICATION_RETENTION_BATCH', ...result });
    } catch {
      this.logger.error('NOTIFICATION_RETENTION_BATCH_FAILED');
    }
  }
}
