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
import { EMAIL_BATCH_LIMIT, EMAIL_SEND_BUDGET_MS } from '../domain/notification-delivery.policy.js';
import { NotificationDeliveryRepository } from '../repositories/notification-delivery.repository.js';
import { NotificationEmailSender } from '../delivery/notification-email.sender.js';

import { NotificationWorkerAdmissionService } from './notification-worker-admission.service.js';
import { WorkerDrain, type WorkerBatchOutcome } from './worker-drain.js';

@Injectable()
export class NotificationEmailDispatchService
  implements OnModuleDestroy, BeforeApplicationShutdown
{
  private readonly logger = new Logger(NotificationEmailDispatchService.name);
  private readonly drain = new WorkerDrain(() =>
    this.logger.error('NOTIFICATION_WORKER_DRAIN_BUDGET_EXCEEDED'),
  );
  constructor(
    private readonly repository: NotificationDeliveryRepository,
    private readonly sender: NotificationEmailSender,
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
      (signal) => this.admission.acquire('email', signal),
    );
  }

  private enabled(): boolean {
    return (
      this.config.get('NOTIFICATION_DISPATCH_ENABLED') === true &&
      this.config.get('NOTIFICATION_EMAIL_ENABLED') === true &&
      Boolean(this.config.get('SMTP_URL'))
    );
  }

  getHealth() {
    return this.drain.snapshot(this.enabled());
  }

  private async runBatch(): Promise<WorkerBatchOutcome> {
    const counts = {
      accepted: 0,
      not_sent_retryable: 0,
      not_sent_permanent: 0,
      unknown: 0,
      terminal: 0,
      deferred: 0,
      cancelled: 0,
      lease_lost: 0,
    };
    try {
      for (let i = 0; i < EMAIL_BATCH_LIMIT && !this.drain.isStopping; i++) {
        const next = await this.repository.claimEmail();
        if (!next) break;
        if (next.kind === 'terminal') {
          counts.terminal++;
          continue;
        }
        const started = performance.now();
        const admission = await this.repository.beginSend(next.claim);
        if (typeof admission === 'string') {
          counts[admission]++;
          continue;
        }
        // Count elapsed transaction time conservatively against both TTL and lease.
        const remaining = Math.floor(
          Math.min(EMAIL_SEND_BUDGET_MS, admission.remainingMs) - (performance.now() - started),
        );
        const sending: boolean = !this.drain.isStopping && remaining > 0;
        const attemptStarted = performance.now();
        const outcome = sending
          ? await this.sender.send(next.claim.id, admission, AbortSignal.timeout(remaining))
          : 'not_sent_retryable';
        if (sending) this.metrics?.observeEmail((performance.now() - attemptStarted) / 1000);
        const result = await this.repository.complete(next.claim, outcome);
        if (result === 'lease_lost') counts.lease_lost++;
        else counts[outcome]++;
      }
      return 'completed';
    } catch {
      // A SENDING lease expires to UNKNOWN if DB completion or process fails.
      this.metrics?.batchFailed('email');
      this.logger.error('NOTIFICATION_EMAIL_BATCH_FAILED');
      return 'failed';
    } finally {
      this.metrics?.recordEmail(counts);
      if (Object.values(counts).some((count) => count > 0))
        this.logger.log({ event: 'NOTIFICATION_EMAIL_BATCH', ...counts });
    }
  }
}
