import { expect, test } from '@playwright/test';

import { login, origin, register } from '../support/real-api-accounts';

const path = '/profile/settings/privacy';
const resource = '/backend/v1/users/me/account-deletion-request';
const password = 'BrowserTest123!';

test('real API: privacy center shows receipt, denies stale-account submission and preserves account access', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto(path);
  await expect(page).toHaveURL(/\/login$/);

  const other = await register(page, 'privacy-other');
  const owner = await register(page, 'privacy-owner');
  await login(page, owner.email, 'ATHLETE');
  await page.goto('/profile/settings');
  // Enter this sensitive route through a fresh document request, not a
  // prefetched/cached client-router transition.
  const [privacyDocument] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === path &&
        response.request().isNavigationRequest() &&
        response.request().resourceType() === 'document',
      { timeout: 15_000 },
    ),
    page.getByRole('link', { name: 'Центр приватності' }).click(),
  ]);
  expect(privacyDocument.status()).toBe(200);
  await expect(page).toHaveURL(path);
  await expect(page.getByRole('heading', { name: 'Центр приватності' })).toBeVisible();
  await expect(page.getByText('Запит на видалення не зареєстровано.')).toBeVisible();

  // A read-only refresh must discard typed credentials even when no receipt exists.
  const ownerPassword = page.getByLabel('Поточний пароль');
  const ownerConfirmation = page.getByRole('checkbox');
  await ownerPassword.fill(password);
  await ownerConfirmation.check();
  const refresh = page.getByRole('button', { name: 'Оновити статус запиту' });
  await refresh.click();
  await expect(ownerPassword).toHaveValue('');
  await expect(ownerConfirmation).not.toBeChecked();
  await expect(refresh).toBeEnabled();

  // Replace the shared session through real login without an artificial
  // unauthenticated gap: an unrelated background 401 would correctly redirect
  // the old tab before we can exercise the stale server action.
  const second = await page.context().newPage();
  const switched = await second.request.post('/backend/v1/auth/login', {
    headers: { origin },
    data: { email: other.email, password },
  });
  expect(switched.status()).toBe(200);
  const current = await page.request.get('/backend/users/me');
  expect(current.status()).toBe(200);
  expect(await current.json()).toMatchObject({ id: other.id });
  await page.bringToFront();
  await expect(page).toHaveURL(path);
  await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
  await page.getByLabel('Поточний пароль').fill(password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Надіслати запит на видалення' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Обліковий запис змінився' }),
  ).toBeVisible();
  const empty = await second.request.get(resource);
  expect(empty.status()).toBe(200);
  expect(await empty.json()).toEqual({ request: null });

  // An explicit submission from the current owner's page registers intake only.
  await second.bringToFront();
  await second.goto(path);
  await expect.poll(() => second.evaluate(() => document.visibilityState)).toBe('visible');
  await second.getByLabel('Поточний пароль').fill(password);
  await second.getByRole('checkbox').check();
  await second.getByRole('button', { name: 'Надіслати запит на видалення' }).click();
  await expect(second.getByText('Запит на видалення отримано — очікує розгляду')).toBeVisible();
  const stored = await second.request.get(resource);
  expect(stored.status()).toBe(200);
  const { request } = await stored.json();
  expect(request).toMatchObject({ status: 'REQUESTED' });
  expect(request.id).toMatch(/^[0-9a-f-]{36}$/);
  await second.reload();
  await expect(second.getByText('Квитанція: ' + request.id)).toBeVisible();
  await expect(second.getByRole('button', { name: 'Надіслати запит на видалення' })).toHaveCount(0);
  const me = await second.request.get('/backend/users/me');
  expect(me.status()).toBe(200);
  expect(await me.json()).toMatchObject({ id: other.id });
  await second.close();
});
