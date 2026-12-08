import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NotificationWorkerMetricsRegistry } from '#common/http-metrics/notification-worker-metrics.registry';
import type { WorkerLifecycleSnapshot } from '#common/http-metrics/notification-worker-lifecycle.types';

import { NotificationWorkerAdmissionService } from './notification-worker-admission.service.js';
import { OutboxDispatchService } from './outbox-dispatch.service.js';
import { NotificationEmailDispatchService } from './notification-email-dispatch.service.js';
import { NotificationRetentionService } from './notification-retention.service.js';

/** Private process-local snapshot, not a readiness or queue availability probe. */
@Injectable()
export class NotificationWorkerHealthService implements OnModuleInit {
  constructor(
    private readonly outbox: OutboxDispatchService,
    private readonly email: NotificationEmailDispatchService,
    private readonly retention: NotificationRetentionService,
    private readonly metrics: NotificationWorkerMetricsRegistry,
    private readonly admission: NotificationWorkerAdmissionService,
  ) {}

  onModuleInit(): void {
    this.metrics.registerLifecycleReader(() => this.snapshot());
    this.metrics.registerAdmissionReader(() => this.admission.telemetry());
  }

  snapshot(): WorkerLifecycleSnapshot {
    return {
      outbox: this.outbox.getHealth(),
      email: this.email.getHealth(),
      retention: this.retention.getHealth(),
    };
  }
}
