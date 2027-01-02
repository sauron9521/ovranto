import { expect, test, type Page } from '@playwright/test';

const adminUrl = 'http://localhost:3310';
const apiUrl = 'http://127.0.0.1:3311';

async function signIn(page: Page, email = 'admin@example.test') {
  await page.goto('/sign-in');
  await page.locator('#admin-email').fill(email);
  await page.locator('#admin-password').fill('FixturePassword123!');
  await page.locator('button[type=submit]').click();
}

test('Chromium stores a secure host-only Admin cookie through the real Next rewrite', async ({
  page,
  context,
}) => {
  await signIn(page);
  await expect(page).toHaveURL(adminUrl + '/');
  await expect(page.locator('nav[aria-label]').first()).toBeVisible();

  const all = await context.cookies(adminUrl);
  const admin = all.find((entry) => entry.name === '__Host-admin-sid');
  expect(admin).toMatchObject({
    domain: 'localhost',
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
  });
  expect(all.some((entry) => entry.name === '__Host-sid')).toBe(false);

  expect((await context.cookies(apiUrl)).some((entry) => entry.name === '__Host-admin-sid')).toBe(
    false,
  );
  expect((await page.request.get('/backend/auth/admin-session')).status()).toBe(200);
});

test('Admin directory recovers an out-of-range page and preserves its filters', async ({
  page,
}) => {
  await signIn(page);
  await expect(page).toHaveURL(adminUrl + '/');

  const directory = '/users?search=fixture-trainer&role=TRAINER';
  await page.goto(directory + '&page=4');

  await expect(page).toHaveURL(adminUrl + directory);
  await expect(
    page.getByRole('row').filter({ hasText: 'fixture-trainer@example.test' }),
  ).toBeVisible();
});

test('retry reloads the trainer review queue and restores keyboard focus', async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(adminUrl + '/');
  expect((await page.request.post('/backend/__fixture/fail-trainer-queue-once')).status()).toBe(
    204,
  );
  await page.goto('/trainer-applications');

  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'Черга заявок тренерів недоступна',
  );
  const retry = page.getByRole('button', { name: 'Повторити' });
  await retry.focus();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('list', { name: 'Заявки тренерів' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Заявки тренерів' })).toBeFocused();
});

async function signInOrdinary(page: Page) {
  await page.goto('/sign-in');
  const status = await page.evaluate(async () => {
    const response = await fetch('/backend/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
    });
    return response.status;
  });
  expect(status).toBe(200);
}

test('an ordinary session can reach Admin sign-in from every protected route', async ({ page }) => {
  await signInOrdinary(page);
  const signInLink = page.getByRole('link', { name: 'Увійти', exact: true });
  for (const route of [
    '/',
    '/users',
    '/users/00000000-0000-4000-8000-000000000009',
    '/notifications',
    '/trainer-applications',
  ]) {
    await page.goto(route);
    await expect(signInLink).toHaveAttribute('href', '/sign-in');
  }
  await signInLink.click();
  await expect(page).toHaveURL(adminUrl + '/sign-in');
  await expect(page.getByRole('heading', { name: 'Вхід адміністратора' })).toBeVisible();
});

test('ordinary cookie never opens Admin; Admin logout preserves the regular cookie', async ({
  page,
  context,
}) => {
  await signInOrdinary(page);
  await page.goto('/');
  await expect(page.locator('main[role=alert]')).toBeVisible();
  expect((await page.request.get('/backend/auth/admin-session')).status()).toBe(401);

  await signIn(page);
  await expect(page).toHaveURL(adminUrl + '/');
  expect((await context.cookies(adminUrl)).map((entry) => entry.name)).toEqual(
    expect.arrayContaining(['__Host-sid', '__Host-admin-sid']),
  );
  const status = await page.evaluate(async () => {
    const response = await fetch('/backend/auth/admin-sign-out', {
      method: 'POST',
      credentials: 'same-origin',
    });
    return response.status;
  });
  expect(status).toBe(204);
  const after = await context.cookies(adminUrl);
  expect(after.find((entry) => entry.name === '__Host-admin-sid')).toBeUndefined();
  expect(after.find((entry) => entry.name === '__Host-sid')?.value).toBe('ordinary-test-token');
  expect((await page.request.get('/backend/users/me')).status()).toBe(200);
  await page.goto('/');
  await expect(page.locator('main[role=alert]')).toBeVisible();
});

test('revoking Admin sessions does not remove the regular login cookie', async ({
  page,
  context,
}) => {
  await signInOrdinary(page);
  await signIn(page);
  await expect(page).toHaveURL(adminUrl + '/');
  const token = (await context.cookies(adminUrl)).find(
    (entry) => entry.name === '__Host-admin-sid',
  );
  expect(token).toBeDefined();
  const revoke = await page.request.post('/backend/auth/admin-sessions/revoke-all');
  expect(revoke.status()).toBe(204);
  expect((await page.request.get('/backend/auth/admin-session')).status()).toBe(401);
  expect((await context.cookies(adminUrl)).some((entry) => entry.name === '__Host-admin-sid')).toBe(
    false,
  );
  expect(
    (await context.cookies(adminUrl)).find((entry) => entry.name === '__Host-sid')?.value,
  ).toBe('ordinary-test-token');
  await page.goto('/');
  await expect(page.locator('main[role=alert]')).toBeVisible();
});

test('pending MFA cannot open the dashboard and explicit restart clears only the Admin cookie', async ({
  page,
  context,
}) => {
  await signInOrdinary(page);
  await signIn(page, 'pending@example.test');
  await expect(page.locator('#admin-totp')).toBeVisible();
  await expect(page.locator('#admin-password')).toHaveCount(0);
  await expect(page).toHaveURL(adminUrl + '/sign-in');
  const pending = (await context.cookies(adminUrl)).find(
    (entry) => entry.name === '__Host-admin-sid',
  );
  expect(pending).toMatchObject({ secure: true, httpOnly: true, path: '/' });
  expect((await page.request.get('/backend/v1/auth/admin-session')).status()).toBe(401);

  const signOut = page.waitForResponse((response) =>
    response.url().endsWith('/backend/v1/auth/admin-sign-out'),
  );
  await page.getByRole('button', { name: 'Почати заново' }).click();
  expect((await signOut).status()).toBe(204);
  await expect(page.locator('#admin-email')).toBeVisible();
  await expect(page.locator('#admin-password')).toHaveValue('');
  expect((await context.cookies(adminUrl)).some((entry) => entry.name === '__Host-admin-sid')).toBe(
    false,
  );
  expect(
    (await context.cookies(adminUrl)).find((entry) => entry.name === '__Host-sid')?.value,
  ).toBe('ordinary-test-token');
  await page.goto('/');
  await expect(page.locator('main[role=alert]')).toBeVisible();
});

test('pending MFA opens Admin only after valid versioned proof rotates its cookie', async ({
  page,
  context,
}) => {
  await signIn(page, 'pending@example.test');
  const code = page.locator('#admin-totp');
  await expect(code).toBeVisible();
  const pending = (await context.cookies(adminUrl)).find(
    (entry) => entry.name === '__Host-admin-sid',
  );
  expect(pending).toBeDefined();
  expect((await page.request.get('/backend/v1/auth/admin-session')).status()).toBe(401);

  const badProof = page.waitForResponse((response) =>
    response.url().endsWith('/backend/v1/auth/admin-mfa/totp'),
  );
  await code.fill('999999');
  await page.getByRole('button', { name: 'Підтвердити код' }).click();
  expect((await badProof).status()).toBe(401);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Код неправильний');
  await expect(page).toHaveURL(adminUrl + '/sign-in');
  await expect(code).toHaveValue('');
  expect(
    (await context.cookies(adminUrl)).find((entry) => entry.name === '__Host-admin-sid')?.value,
  ).toBe(pending!.value);

  const proof = page.waitForResponse((response) =>
    response.url().endsWith('/backend/v1/auth/admin-mfa/totp'),
  );
  const identity = page.waitForResponse((response) =>
    response.url().endsWith('/backend/v1/auth/admin-session'),
  );
  await code.fill('001234');
  await page.getByRole('button', { name: 'Підтвердити код' }).click();
  const verified = await proof;
  expect(verified.status()).toBe(200);
  expect(verified.request().postDataJSON()).toEqual({ code: '001234' });
  expect((await identity).status()).toBe(200);
  await expect(page).toHaveURL(adminUrl + '/');
  await expect(page.locator('nav[aria-label]').first()).toBeVisible();
  const rotated = (await context.cookies(adminUrl)).find(
    (entry) => entry.name === '__Host-admin-sid',
  );
  expect(rotated).toMatchObject({ secure: true, httpOnly: true, path: '/' });
  expect(rotated?.value).not.toBe(pending!.value);
  expect(
    (
      await page.request.get('/backend/v1/auth/admin-session', {
        headers: { cookie: '__Host-admin-sid=' + pending!.value },
      })
    ).status(),
  ).toBe(401);
});

for (const copy of [
  {
    locale: 'uk',
    directory: 'Користувачі',
    detail: 'Деталі користувача',
    detailUnavailable: 'Деталі недоступні',
    backToDirectory: 'Назад до користувачів',
    search: 'Пошук за електронною поштою',
    role: 'Роль',
    status: 'Статус',
    createdFrom: 'Зареєстровано з (UTC)',
    createdTo: 'Зареєстровано до (UTC)',
    apply: 'Застосувати фільтри',
    page: 'Сторінка',
    next: 'Далі',
    unavailable: 'Список користувачів поки недоступний',
    retry: 'Повторити',
    queue: 'Заявки тренерів',
    queueUnavailable: 'Черга заявок тренерів недоступна',
    inbox: 'Сповіщення',
    readiness: 'Готовність API',
    checkAgain: 'Перевірити готовність API повторно',
    signIn: 'Увійти',
    forbidden: 'Недостатньо прав для перегляду',
  },
  {
    locale: 'en',
    directory: 'Users',
    detail: 'User details',
    detailUnavailable: 'Details unavailable',
    backToDirectory: 'Back to users',
    search: 'Search by email',
    role: 'Role',
    status: 'Status',
    createdFrom: 'Registered from (UTC)',
    createdTo: 'Registered through (UTC)',
    apply: 'Apply filters',
    page: 'Page',
    next: 'Next',
    unavailable: 'User directory unavailable',
    retry: 'Try again',
    queue: 'Trainer applications',
    queueUnavailable: 'The trainer application queue is unavailable',
    inbox: 'Notifications',
    readiness: 'API readiness',
    checkAgain: 'Check API readiness again',
    signIn: 'Sign in',
    forbidden: 'Insufficient permissions',
  },
]) {
  test(`Admin recovery and narrow directory navigation work in ${copy.locale}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 320, height: 760 });
    await context.addCookies([{ name: 'gym-locale', value: copy.locale, url: adminUrl }]);
    await signIn(page);
    await expect(page).toHaveURL(adminUrl + '/');
    const main = page.getByRole('main');
    await main.getByRole('button', { name: copy.checkAgain }).press('Enter');
    await expect(main.getByRole('heading', { name: copy.readiness })).toBeFocused();

    expect((await page.request.post('/backend/__fixture/fail-directory-once')).status()).toBe(204);
    const directory =
      '/users?search=fixture-paged&role=TRAINER&status=SUSPENDED&createdFrom=2026-11-01&createdTo=2026-11-01';
    await page.goto(directory + '&page=2');
    await expect(main.getByRole('alert')).toContainText(copy.unavailable);
    await main.getByRole('button', { name: copy.retry }).press('Enter');
    await expect(main.getByRole('heading', { name: copy.directory, exact: true })).toBeFocused();
    await expect(
      main.getByRole('row').filter({ hasText: 'fixture-paged-21@example.test' }),
    ).toBeVisible();

    await main.getByRole('searchbox', { name: copy.search }).fill('fixture-paged');
    await main.getByRole('combobox', { name: copy.role }).selectOption('TRAINER');
    await main.getByRole('combobox', { name: copy.status }).selectOption('SUSPENDED');
    await main.getByLabel(copy.createdFrom).fill('2026-11-01');
    await main.getByLabel(copy.createdTo).fill('2026-11-01');
    await main.getByRole('button', { name: copy.apply }).press('Enter');
    const next = main
      .getByRole('navigation', { name: copy.page })
      .getByRole('link', { name: copy.next });
    await expect(next).toHaveAttribute('href', directory + '&page=2');
    await next.focus();
    await expect(next).toBeInViewport();
    await next.press('Enter');
    await expect(
      main.getByRole('row').filter({ hasText: 'fixture-paged-21@example.test' }),
    ).toBeVisible();
    await expect(main.getByRole('row')).toHaveCount(2);
    await expect(main.getByRole('row').filter({ hasText: /fixture-paged-2[23]@/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

    const lastRow = main.getByRole('row').filter({ hasText: 'fixture-paged-21@example.test' });
    expect((await page.request.post('/backend/__fixture/fail-user-detail-once')).status()).toBe(
      204,
    );
    await lastRow.getByRole('link').press('Enter');
    await expect(main.getByRole('alert')).toContainText(copy.detailUnavailable);
    await expect(main.getByRole('heading', { name: 'fixture-paged-21@example.test' })).toHaveCount(
      0,
    );
    await main.getByRole('button', { name: copy.retry }).press('Enter');
    await expect(main.getByRole('heading', { name: copy.detail, exact: true })).toBeFocused();
    await expect(
      main.getByRole('heading', { name: 'fixture-paged-21@example.test' }),
    ).toBeVisible();
    const back = main.getByRole('link', { name: copy.backToDirectory, exact: true });
    await expect(back).toHaveAttribute('href', directory + '&page=2');
    await back.press('Enter');
    await expect(page).toHaveURL(adminUrl + directory + '&page=2');
    await expect(lastRow).toBeVisible();

    expect((await page.request.post('/backend/__fixture/fail-trainer-queue-once')).status()).toBe(
      204,
    );
    await page.goto('/trainer-applications');
    await expect(main.getByRole('alert')).toContainText(copy.queueUnavailable);
    await main.getByRole('button', { name: copy.retry }).press('Enter');
    await expect(main.getByRole('heading', { name: copy.queue })).toBeFocused();
    await expect(main.getByRole('list', { name: copy.queue })).toBeVisible();

    await page.goto('/notifications');
    await expect(main.getByRole('heading', { name: copy.inbox, exact: true })).toBeVisible();
    expect((await page.request.post('/backend/v1/auth/admin-sign-out')).status()).toBe(204);
    await page.goto(directory);
    await expect(page.getByRole('link', { name: copy.signIn, exact: true })).toHaveAttribute(
      'href',
      '/sign-in',
    );
    await expect(page.getByRole('button', { name: copy.retry })).toHaveCount(0);

    await signIn(page, 'plain-admin@example.test');
    await expect(page).toHaveURL(adminUrl + '/');
    await page.goto(directory);
    await expect(main.getByRole('alert')).toContainText(copy.forbidden);
    await expect(main.getByRole('button', { name: copy.retry })).toHaveCount(0);
  });
}
