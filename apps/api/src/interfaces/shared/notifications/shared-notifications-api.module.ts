import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { NotificationOwnerAuthorizationPolicy } from './policies/notification-owner-authorization.policy.js';
import { AccountsModule } from '#core/accounts/accounts.module';
import { NotificationsModule } from '#core/notifications/notifications.module';
import { NotificationSettingsController } from './controllers/notification-settings.controller.js';

import { NotificationInboxController } from './controllers/notification-inbox.controller.js';

@Module({
  imports: [NotificationsModule, AccountsModule, ApiAuthorizationModule],
  providers: [NotificationOwnerAuthorizationPolicy],
  controllers: [NotificationSettingsController, NotificationInboxController],
})
export class SharedNotificationsApiModule {}
