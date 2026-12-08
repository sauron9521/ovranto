import { Module } from '@nestjs/common';
import { NotificationWorkerMetricsModule } from '#common/http-metrics/notification-worker-metrics.module';
import { OutboxDispatchRepository } from './repositories/outbox-dispatch.repository.js';
import { OutboxDispatchService } from './services/outbox-dispatch.service.js';
import { NotificationEmailSender } from './delivery/notification-email.sender.js';
import { NotificationEmailDispatchService } from './services/notification-email-dispatch.service.js';
import { NotificationRetentionRepository } from './repositories/notification-retention.repository.js';
import { NotificationRetentionService } from './services/notification-retention.service.js';
import { NotificationDeliveryRepository } from './repositories/notification-delivery.repository.js';

import { NotificationWorkerAdmissionService } from './services/notification-worker-admission.service.js';
import { NotificationWorkerHealthService } from './services/notification-worker-health.service.js';

@Module({
  imports: [NotificationWorkerMetricsModule],
  controllers: [],
  providers: [
    OutboxDispatchRepository,
    OutboxDispatchService,
    NotificationDeliveryRepository,
    NotificationRetentionRepository,
    NotificationRetentionService,
    NotificationEmailSender,
    NotificationEmailDispatchService,
    NotificationWorkerHealthService,
    NotificationWorkerAdmissionService,
  ],
  exports: [],
})
export class NotificationWorkerModule {}
