import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { AdminInboxAuthorizationPolicy } from '../../policies/admin-inbox-authorization.policy.js';
import type { AdminNotificationInboxService } from '#core/notifications/public-api';
import { AdminNotificationInboxController } from '../../controllers/admin-notification-inbox.controller.js';

const principal: HttpAuthorizationPrincipal = {
  realm: 'admin',
  id: 'operator',
  role: 'ADMIN',
  assurance: 'totp',
};

describe('AdminNotificationInboxController', () => {
  it('forwards only the authenticated identity, validated query and notification ID', async () => {
    const service = {
      list: vi.fn(),
      unreadCount: vi.fn(),
      detail: vi.fn(),
      markRead: vi.fn(),
      markAllRead: vi.fn(),
    };
    const authorization = { authorize: vi.fn().mockResolvedValue(undefined) };
    const controller = new AdminNotificationInboxController(
      service as unknown as AdminNotificationInboxService,
      authorization as never,
    );
    await controller.list(principal, { limit: '10' });
    await controller.unreadCount(principal, {});
    await controller.detail(principal, 'notice', {});
    await controller.markRead(principal, 'notice', {});
    await controller.markAllRead(principal, {});
    expect(authorization.authorize).toHaveBeenCalledTimes(5);
    expect(authorization.authorize).toHaveBeenCalledWith(
      AdminInboxAuthorizationPolicy,
      'requireReadInbox',
      principal,
    );
    expect(authorization.authorize).toHaveBeenNthCalledWith(
      4,
      AdminInboxAuthorizationPolicy,
      'requireMarkRead',
      principal,
    );
    expect(authorization.authorize).toHaveBeenNthCalledWith(
      5,
      AdminInboxAuthorizationPolicy,
      'requireMarkRead',
      principal,
    );
    expect(service.list).toHaveBeenCalledExactlyOnceWith('operator', { limit: '10' });
    expect(service.unreadCount).toHaveBeenCalledExactlyOnceWith('operator');
    expect(service.detail).toHaveBeenCalledExactlyOnceWith('operator', 'notice');
    expect(service.markRead).toHaveBeenCalledExactlyOnceWith('operator', 'notice');
    expect(service.markAllRead).toHaveBeenCalledExactlyOnceWith('operator');
  });
  it('rejects expected owner mismatch before all service calls', async () => {
    const service = {
      list: vi.fn(),
      unreadCount: vi.fn(),
      detail: vi.fn(),
      markRead: vi.fn(),
      markAllRead: vi.fn(),
    };
    const authorization = { authorize: vi.fn().mockResolvedValue(undefined) };
    const controller = new AdminNotificationInboxController(
      service as unknown as AdminNotificationInboxService,
      authorization as never,
    );
    for (const action of [
      () => controller.list(principal, {}, 'other'),
      () => controller.unreadCount(principal, {}, 'other'),
      () => controller.detail(principal, 'notice', {}, 'other'),

      () => controller.markRead(principal, 'notice', {}, 'other'),
      () => controller.markAllRead(principal, {}, 'other'),
    ])
      await expect(action()).rejects.toThrow('Notification account changed');
    expect(authorization.authorize).not.toHaveBeenCalled();
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
  });

  it('denies reads and mutations before any service calls', async () => {
    const service = {
      list: vi.fn(),
      unreadCount: vi.fn(),
      detail: vi.fn(),
      markRead: vi.fn(),
      markAllRead: vi.fn(),
    };
    const authorization = {
      authorize: vi.fn().mockRejectedValue(new Error('Insufficient administrative permissions')),
    };
    const controller = new AdminNotificationInboxController(
      service as never,
      authorization as never,
    );
    await expect(controller.list(principal, {})).rejects.toThrow(
      'Insufficient administrative permissions',
    );
    await expect(controller.unreadCount(null, {})).rejects.toThrow(
      'Insufficient administrative permissions',
    );
    await expect(
      controller.detail({ realm: 'ordinary', id: 'operator', role: 'ATHLETE' }, 'notice', {}),
    ).rejects.toThrow('Insufficient administrative permissions');
    expect(authorization.authorize).toHaveBeenCalledTimes(1);
    expect(service.list).not.toHaveBeenCalled();
    expect(service.unreadCount).not.toHaveBeenCalled();
    expect(service.detail).not.toHaveBeenCalled();
    await expect(controller.markRead(principal, 'notice', {})).rejects.toThrow(
      'Insufficient administrative permissions',
    );
    await expect(controller.markAllRead(principal, {})).rejects.toThrow(
      'Insufficient administrative permissions',
    );
    await expect(controller.markRead(null, 'notice', {})).rejects.toThrow(
      'Insufficient administrative permissions',
    );
    await expect(
      controller.markAllRead({ realm: 'ordinary', id: 'operator', role: 'TRAINER' }, {}),
    ).rejects.toThrow('Insufficient administrative permissions');
    expect(authorization.authorize).toHaveBeenCalledTimes(3);
    expect(service.markRead).not.toHaveBeenCalled();
    expect(service.markAllRead).not.toHaveBeenCalled();
  });
});
