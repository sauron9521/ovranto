import { Module } from '@nestjs/common';
import { NotificationSettingsRepository } from './repositories/notification-settings.repository.js';
import { NotificationSettingsService } from './services/notification-settings.service.js';

import { NotificationInboxRepository } from './repositories/notification-inbox.repository.js';
import { NotificationInboxService } from './services/notification-inbox.service.js';

import { AdminNotificationInboxRepository } from './repositories/admin-notification-inbox.repository.js';
import { AdminNotificationInboxService } from './services/admin-notification-inbox.service.js';

@Module({
  controllers: [],
  providers: [
    NotificationSettingsRepository,
    NotificationSettingsService,
    NotificationInboxRepository,
    NotificationInboxService,
    AdminNotificationInboxRepository,
    AdminNotificationInboxService,
  ],
  exports: [NotificationSettingsService, NotificationInboxService, AdminNotificationInboxService],
})
export class NotificationsModule {}
