import { Injectable } from '@nestjs/common';

import { OutboxDispatchService } from './outbox-dispatch.service.js';
import { NotificationEmailDispatchService } from './notification-email-dispatch.service.js';
import { NotificationRetentionService } from './notification-retention.service.js';
import type { WorkerHealthSnapshot } from './worker-drain.js';

/** Private process-local snapshot, not a readiness or queue availability probe. */
@Injectable()
export class NotificationWorkerHealthService {
  constructor(
    private readonly outbox: OutboxDispatchService,
    private readonly email: NotificationEmailDispatchService,
    private readonly retention: NotificationRetentionService,
  ) {}

  snapshot(): Readonly<Record<'outbox' | 'email' | 'retention', WorkerHealthSnapshot>> {
    return {
      outbox: this.outbox.getHealth(),
      email: this.email.getHealth(),
      retention: this.retention.getHealth(),
    };
  }
}
