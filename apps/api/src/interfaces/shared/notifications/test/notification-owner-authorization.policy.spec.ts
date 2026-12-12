import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { NotificationInboxController } from '../controllers/notification-inbox.controller.js';
import { NotificationSettingsController } from '../controllers/notification-settings.controller.js';
import {
  NotificationOwnerAuthorizationPolicy,
  authorizeNotificationOwner,
} from '../policies/notification-owner-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const notificationId = '11111111-1111-4111-8111-111111111111';

function fixture(authorization: AuthorizationService) {
  const inbox = {
    list: vi.fn(),
    unreadCount: vi.fn(),
    detail: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
  };
  const settings = { get: vi.fn(), patch: vi.fn() };
  const users = { getAccountCapabilities: vi.fn() };
  const inboxController = new NotificationInboxController(
    inbox as never,
    users as never,
    authorization,
  );
  const settingsController = new NotificationSettingsController(settings as never, authorization);
  const calls = (owner: string, expected?: string, audience?: string) => [
    () => inboxController.list(owner, {}, expected, audience),
    () => inboxController.unreadCount(owner, {}, expected, audience),
    () => inboxController.detail(owner, notificationId, {}, expected, audience),
    () => inboxController.markRead(owner, notificationId, {}, expected, audience),
    () => inboxController.markAllRead(owner, {}, expected, audience),
    () => settingsController.get(owner, {}, expected),
    () => settingsController.patch(owner, { quietHoursEnabled: false }, {}, expected),
  ];
  return { calls, users, methods: [...Object.values(inbox), ...Object.values(settings)] };
}

describe('Notification owner authorization', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [NotificationOwnerAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it('admits authenticated owner identity without any role grant', async () => {
    expect(
      await authorization.can(NotificationOwnerAuthorizationPolicy, 'accessOwnNotifications', {
        id,
      }),
    ).toBe(true);
    await expect(authorizeNotificationOwner(authorization, id)).resolves.toBeUndefined();
    const { calls, methods, users } = fixture(authorization);
    for (const [index, call] of calls(id, id).entries()) {
      await call();
      expect(methods[index]!.mock.calls).toHaveLength(1);
      expect(methods[index]!.mock.calls[0]![0]).toBe(id);
    }
    expect(users.getAccountCapabilities).not.toHaveBeenCalled();
  });

  it('rejects invalid identities without accessing notifications or settings', async () => {
    const { calls, methods } = fixture(authorization);
    for (const owner of ['', 'invalid']) {
      for (const call of calls(owner))
        await expect(call()).rejects.toThrow('Insufficient permissions');
    }
    for (const owner of [null, { id: 'invalid' }]) {
      expect(
        await authorization.can(
          NotificationOwnerAuthorizationPolicy,
          'accessOwnNotifications',
          owner,
        ),
      ).toBe(false);
      await expect(
        authorization.authorize(
          NotificationOwnerAuthorizationPolicy,
          'requireAccessOwnNotifications',
          owner,
        ),
      ).rejects.toThrow('Insufficient permissions');
    }
    for (const method of methods) expect(method).not.toHaveBeenCalled();
  });

  it('keeps owner fences and audience checks ahead of service admission', async () => {
    const authorize = vi.fn().mockResolvedValue(undefined);
    const { calls, methods, users } = fixture({ authorize } as never);
    for (const call of calls(id, 'different', 'invalid'))
      expect(call).toThrow('Notification account changed');
    for (const call of calls(id, id, 'invalid').slice(0, 5))
      expect(call).toThrow('Invalid notification audience');
    users.getAccountCapabilities.mockResolvedValue({ athlete: true, trainer: false, admin: false });
    for (const call of calls(id, id, 'trainer').slice(0, 5))
      await expect(call()).rejects.toThrow('Current trainer approval is required');
    expect(authorize).not.toHaveBeenCalled();
    for (const method of methods) expect(method).not.toHaveBeenCalled();
  });

  it('does not delegate when the policy rejects', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { calls, methods } = fixture({ authorize } as never);
    for (const call of calls(id)) await expect(call()).rejects.toThrow('denied');
    expect(authorize).toHaveBeenCalledTimes(7);
    for (const args of authorize.mock.calls) {
      expect(args).toEqual([
        NotificationOwnerAuthorizationPolicy,
        'requireAccessOwnNotifications',
        { id },
      ]);
      expect(Object.isFrozen(args[2])).toBe(true);
    }
    for (const method of methods) expect(method).not.toHaveBeenCalled();
  });
});
