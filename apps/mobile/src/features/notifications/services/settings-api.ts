import { writeCompatibleApiRoute, type paths } from '@ovranto/api-client';
import { onlineManager, queryOptions } from '@tanstack/react-query';
import { parseNotificationSettings } from '../lib/settings-contract';
import { accountQueryKeys } from '@/shared/api/query-client';
import {
  isMissingMobileReadRoute,
  MobileSessionExpiredError,
  mobileReadError,
} from '@/shared/api/api-error-policy';
import { assertInboxCurrent, type InboxScope } from './inbox-api';

export type { NotificationSettings } from '../lib/settings-contract';

const path = '/users/me/notification-settings';
const readPath = '/v1/users/me/notification-settings';
type Resource = paths[typeof path];
export type SettingsPatch = Resource['patch']['requestBody']['content']['application/json'];

function apiFor(scope: InboxScope, signal?: AbortSignal) {
  assertInboxCurrent(scope, signal);
  if (!onlineManager.isOnline()) throw new Error('Notification settings unavailable offline');
  const api = scope.getScopedApi(() => scope.isCurrent() && !signal?.aborted);
  if (!api) throw new Error('Notification settings session unavailable');
  return api;
}
async function confirmed(scope: InboxScope, status: number, data: unknown, signal?: AbortSignal) {
  assertInboxCurrent(scope, signal);
  if (status === 401) {
    await scope.signOut();
    throw new MobileSessionExpiredError();
  }
  if (status !== 200) throw mobileReadError(status, 'Notification settings request failed');
  return parseNotificationSettings(data);
}
const headers = (scope: InboxScope) => ({ 'x-notification-owner': scope.ownerId });

/** Fresh scoped GET, also used by the reminder preparation boundary. */
export async function readNotificationSettings(scope: InboxScope, signal: AbortSignal) {
  const options = { headers: headers(scope), signal };
  let result = await apiFor(scope, signal).GET(readPath, options);
  if (isMissingMobileReadRoute(result, readPath)) {
    result = await apiFor(scope, signal).GET(path, options);
  }
  return confirmed(scope, result.response.status, result.data, signal);
}

export function notificationSettingsOptions(scope: InboxScope) {
  return queryOptions({
    queryKey: accountQueryKeys.notificationSettings(scope.ownerId),
    queryFn: ({ signal }) => readNotificationSettings(scope, signal),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  });
}
export async function writeNotificationSettings(scope: InboxScope, body: SettingsPatch) {
  const api = apiFor(scope);
  const result = await writeCompatibleApiRoute(
    'PATCH',
    path,
    (uri) => api.PATCH(uri, { headers: headers(scope), body }),
    () => scope.isCurrent() && onlineManager.isOnline(),
  );
  const settings = await confirmed(scope, result.response.status, result.data);
  const scalarFields = [
    'quietHoursEnabled',
    'quietStartMinute',
    'quietEndMinute',
    'reminderLeadMinutes',
  ] as const;
  const matchesFields = scalarFields.every(
    (field) => body[field] === undefined || settings[field] === body[field],
  );
  const matchesPreferences = (body.preferences ?? []).every((requested) =>
    settings.preferences.some(
      (saved) =>
        saved.category === requested.category &&
        saved.channel === requested.channel &&
        saved.enabled === requested.enabled,
    ),
  );
  if (!matchesFields || !matchesPreferences)
    throw new Error('Notification settings write could not be confirmed');
  return settings;
}
