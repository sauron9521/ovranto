import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { NotificationsModule } from '#core/notifications/notifications.module';
import { AdminNotificationInboxController } from './controllers/admin-notification-inbox.controller.js';

import { AdminInboxAuthorizationPolicy } from './policies/admin-inbox-authorization.policy.js';

@Module({
  imports: [NotificationsModule, ApiAuthorizationModule],
  controllers: [AdminNotificationInboxController],
  providers: [AdminInboxAuthorizationPolicy],
})
export class AdminNotificationsApiModule {}
