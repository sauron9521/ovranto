import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AdminInboxAuthorizationPolicy } from '../../policies/admin-inbox-authorization.policy.js';
import { GUARDS_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AdminCookieRoute, ADMIN_COOKIE_ROUTE } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { NotificationsModule } from '#core/notifications/notifications.module';
import { AdminNotificationsApiModule } from '../../admin-notifications-api.module.js';
import { AdminNotificationInboxController } from '../../controllers/admin-notification-inbox.controller.js';

describe('Admin notifications adapter registry', () => {
  it('owns only the admin cookie-authenticated controller', () => {
    expect(AdminCookieRoute).toBeTypeOf('function');
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AdminNotificationsApiModule)).toEqual([
      AdminNotificationInboxController,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AdminNotificationsApiModule)).toEqual([
      NotificationsModule,
      ApiAuthorizationModule,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AdminNotificationsApiModule)).toEqual([
      AdminInboxAuthorizationPolicy,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, AdminNotificationInboxController)).toBe(
      'admin/notifications',
    );
    expect(Reflect.getMetadata(ADMIN_COOKIE_ROUTE, AdminNotificationInboxController)).toBe(true);
    expect(
      Reflect.getMetadata('authentication:route', AdminNotificationInboxController),
    ).toMatchObject({ public: false, providers: [AdminSessionCookieProvider] });
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminNotificationInboxController)).toEqual([
      AdminOriginGuard,
      AdminSessionPurposeGuard,
    ]);
  });
});
