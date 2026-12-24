import { expect, test } from '@playwright/test';

import { createMobileApi } from '../../../mobile/src/shared/api/client';
import { issueMobileTokens } from '../../../mobile/src/features/auth/api/mobile-token-api';
import {
  createDeletionIntake,
  type DeletionStatus,
} from '../../../mobile/src/features/app-settings/model/deletion-intake';
import { register } from '../support/real-api-accounts';

const apiOrigin = 'http://127.0.0.1:3201';
const password = 'BrowserTest123!';

/** Real bearer adapter and intake controller against disposable Nest/PostgreSQL.
 * This is not an Android/iOS device or SecureStore acceptance test. */
test('real API: mobile privacy intake is owner-scoped, persists receipt and preserves account access', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const a = await register(page, 'mobile-privacy-a');
  const b = await register(page, 'mobile-privacy-b');
  const guest = createMobileApi(apiOrigin, () => null);
  const issuedA = await issueMobileTokens(guest, a.email, password);
  const issuedB = await issueMobileTokens(guest, b.email, password);
  expect(issuedA.response.status).toBe(200);
  expect(issuedB.response.status).toBe(200);
  const apiA = createMobileApi(apiOrigin, () => issuedA.data!.accessToken);
  const apiB = createMobileApi(apiOrigin, () => issuedB.data!.accessToken);
  expect((await apiA.GET('/v1/users/me')).data).toMatchObject({ id: a.id });
  expect((await apiB.GET('/v1/users/me')).data).toMatchObject({ id: b.id });
  let current = true;
  let status: DeletionStatus | undefined;
  const makeFlow = () =>
    createDeletionIntake({
      getScopedApi: (isCurrent) =>
        createMobileApi(apiOrigin, () => {
          if (!isCurrent()) throw new Error('session-changed');
          return issuedA.data!.accessToken;
        }),
      isCurrent: () => current,
      isOnline: () => true,
      publish: (next) => {
        status = next;
      },
    });

  const stale = makeFlow();
  await stale.read();
  expect(status).toEqual({ kind: 'ready', request: null });
  current = false;
  await stale.submit(password, true);
  expect((await apiA.GET('/v1/users/me/account-deletion-request')).data).toEqual({ request: null });
  expect((await apiB.GET('/v1/users/me/account-deletion-request')).data).toEqual({ request: null });
  stale.close();

  current = true;
  const active = makeFlow();
  await active.read();
  await active.submit(password, true);
  expect(status).toMatchObject({ kind: 'ready', request: { status: 'REQUESTED' } });
  const persisted = await apiA.GET('/v1/users/me/account-deletion-request');
  expect(persisted.response.status).toBe(200);
  expect(status).toEqual({ kind: 'ready', request: persisted.data!.request });
  expect((await apiB.GET('/v1/users/me/account-deletion-request')).data).toEqual({ request: null });
  expect((await apiA.GET('/v1/users/me')).data).toMatchObject({ id: a.id });
  active.close();
});
