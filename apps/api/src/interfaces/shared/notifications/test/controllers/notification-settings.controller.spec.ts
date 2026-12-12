import type { NotificationSettingsService } from '#core/notifications/public-api';
import { NotificationSettingsController } from '../../controllers/notification-settings.controller.js';

describe('NotificationSettingsController', () => {
  const get = vi.fn();
  const patch = vi.fn();
  const authorization = { authorize: vi.fn() };
  const controller = new NotificationSettingsController(
    {
      get,
      patch,
    } as unknown as NotificationSettingsService,
    authorization as never,
  );
  const actor = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
  const expected = { quietHoursEnabled: false };

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
  });

  it('reads only the authenticated account', async () => {
    get.mockResolvedValue(expected);
    await expect(controller.get(actor, {})).resolves.toBe(expected);
    expect(get).toHaveBeenCalledExactlyOnceWith(actor);
  });

  it('forwards only the actor and validated partial settings', async () => {
    patch.mockResolvedValue(expected);
    const input = { quietHoursEnabled: false };
    await expect(controller.patch(actor, input, {})).resolves.toBe(expected);
    expect(patch).toHaveBeenCalledExactlyOnceWith(actor, input);
  });
  it('rejects another expected account before any read or write', () => {
    expect(() => controller.get(actor, {}, 'other')).toThrow('Notification account changed');
    expect(() => controller.patch(actor, { quietHoursEnabled: false }, {}, 'other')).toThrow(
      'Notification account changed',
    );
    expect(get).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
  });
});
