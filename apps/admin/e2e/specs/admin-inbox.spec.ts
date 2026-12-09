import { expect, test, type Page } from '@playwright/test';

const path = '/backend/v1/admin/notifications';
const noticeTitle = 'Заявка тренера потребує розгляду';
const queueLink = 'Відкрити чергу заявок тренерів';
const bell = (page: Page, count: number) =>
  page.getByRole('link', { name: 'Непрочитані сповіщення: ' + count });
const notice = (page: Page) => page.getByRole('heading', { name: noticeTitle });

async function signIn(page: Page, email = 'admin@example.test') {
  await page.goto('/sign-in');
  await page.locator('#admin-email').fill(email);
  await page.locator('#admin-password').fill('FixturePassword123!');
  await page.locator('button[type=submit]').click();
  await expect(page).toHaveURL('http://localhost:3310/');
}

async function openInbox(page: Page) {
  await signIn(page);
  await page.goto('/notifications');
  await expect(notice(page)).toBeVisible();
  await expect(bell(page, 1)).toBeVisible();
}

test('operator uses keyboard to read a notice without completing a pending application', async ({
  page,
}) => {
  await signIn(page);
  const inboxBell = bell(page, 1);
  await inboxBell.focus();
  await expect(inboxBell).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/notifications$/);
  await expect(notice(page)).toBeVisible();

  const queue = page.getByRole('link', { name: queueLink });
  await queue.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Усі', exact: true })).toBeFocused();

  await expect(page.getByText(/а не кількість завдань/)).toBeVisible();
  const mark = page.getByRole('button', { name: 'Позначити прочитаним', exact: true });
  await mark.focus();
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      response.url().includes('/admin/notifications/') &&
      response.url().endsWith('/read'),
  );
  await page.keyboard.press('Space');
  expect((await saved).status()).toBe(200);
  await expect(bell(page, 0)).toBeVisible();
  await expect(notice(page)).toBeVisible();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toBeFocused();
  const status = page.getByRole('main').getByRole('status');
  await expect(status).toContainText('Непрочитані сповіщення: 0');

  await page.keyboard.press('Tab');
  await expect(queue).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Усі', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  const unreadFilter = page.getByRole('button', { name: 'Непрочитані', exact: true });
  await expect(unreadFilter).toBeFocused();
  await page.keyboard.press('Space');
  await expect(unreadFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Немає сповіщень для перегляду.')).toBeVisible();
  await queue.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/trainer-applications$/);
  await expect(page.getByText('Заявок на розгляді: 1', { exact: true })).toBeVisible();
  await expect(page.getByText('Fixture pending application')).toBeVisible();
});

test('ordinary Admin session cannot read inbox or protected review queue', async ({ page }) => {
  await signIn(page, 'plain-admin@example.test');
  await page.goto('/notifications');
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'Доступ до сповіщень змінився',
  );
  await expect(notice(page)).toHaveCount(0);
  await expect(page.getByRole('link', { name: queueLink })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Непрочитані сповіщення/ })).toHaveCount(0);
  expect((await page.request.get(path)).status()).toBe(403);
  expect((await page.request.post(path + '/read-all')).status()).toBe(403);
  await page.goto('/trainer-applications');
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'У вас немає доступу до черги заявок тренерів',
  );
  await expect(page.getByText('Fixture pending application')).toHaveCount(0);
});

test('ordinary product cookie does not authorize inbox reads or writes', async ({ page }) => {
  await page.goto('/sign-in');
  expect(
    await page.evaluate(
      async () => (await fetch('/backend/auth/login', { method: 'POST' })).status,
    ),
  ).toBe(200);
  await page.goto('/notifications');
  await expect(page.getByRole('link', { name: 'Увійти', exact: true })).toHaveAttribute(
    'href',
    '/sign-in',
  );
  await expect(notice(page)).toHaveCount(0);
  expect((await page.request.get(path)).status()).toBe(401);
  expect((await page.request.post(path + '/read-all')).status()).toBe(401);
});

for (const status of [401, 403] as const) {
  test(
    'open inbox fails closed after current access is revoked (' + status + ')',
    async ({ page }) => {
      await openInbox(page);
      const revoked = await page.request.post(
        status === 401
          ? '/backend/auth/admin-sessions/revoke-all'
          : '/backend/__fixture/revoke-inbox',
      );
      expect(revoked.status()).toBe(204);
      await page.getByRole('button', { name: 'Оновити', exact: true }).click();
      await expect(page.getByRole('main').getByRole('alert')).toContainText(
        status === 401
          ? 'Для доступу потрібна окрема адміністративна сесія'
          : 'Доступ до сповіщень змінився',
      );
      await expect(notice(page)).toHaveCount(0);
      await expect(page.getByRole('link', { name: /Непрочитані сповіщення/ })).toHaveCount(0);
      await expect(page.getByRole('link', { name: queueLink })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Позначити/ })).toHaveCount(0);
      expect((await page.request.get(path)).status()).toBe(status);
      await expect(
        page.getByRole('link', {
          name: status === 401 ? 'Увійти' : 'Відкрити сповіщення повторно',
          exact: true,
        }),
      ).toBeVisible();
    },
  );
}

test('browser proxy preserves the stale-owner and foreign-notification denial', async ({
  page,
}) => {
  await openInbox(page);
  const foreignId = '00000000-0000-4000-8000-000000000099';
  expect((await page.request.get(path, { headers: { 'x-inbox-owner': foreignId } })).status()).toBe(
    409,
  );
  expect((await page.request.patch(path + '/' + foreignId + '/read')).status()).toBe(404);
  await expect(bell(page, 1)).toBeVisible();
  await expect(notice(page)).toBeVisible();
});

test('focus-driven permission revalidation hides protected content and recovers keyboard focus', async ({
  page,
}) => {
  await openInbox(page);
  const mark = page.getByRole('button', { name: 'Позначити прочитаним', exact: true });
  await mark.focus();
  await expect(mark).toBeFocused();
  const heading = page.getByRole('heading', { level: 1 });
  let release!: () => void;
  let intercepted!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    intercepted = resolve;
  });
  await page.route('**/backend/v1/admin/notifications**', async (route) => {
    if (route.request().method() === 'GET') {
      intercepted();
      await held;
    }
    await route.continue();
  });
  let writes = 0;
  page.on('request', (request) => {
    if (
      request.url().includes('/admin/notifications') &&
      ['PATCH', 'POST'].includes(request.method())
    )
      writes++;
  });

  try {
    expect((await page.request.post('/backend/__fixture/revoke-inbox')).status()).toBe(204);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await started;
    await expect(notice(page)).toHaveCount(0);
    await expect(mark).toHaveCount(0);
    await expect(page.getByRole('link', { name: queueLink })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Непрочитані сповіщення/ })).toHaveCount(0);
    await expect(heading).toBeFocused();
    await expect(page.getByRole('button', { name: /Позначити всі/ })).toBeDisabled();
    await expect(page.getByRole('main').getByRole('status')).not.toContainText(
      'Непрочитані сповіщення: 1',
    );
  } finally {
    release();
  }
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'Доступ до сповіщень змінився',
  );
  await expect(heading).toBeFocused();
  await page.keyboard.press('Tab');
  const recovery = page.getByRole('link', { name: 'Відкрити сповіщення повторно', exact: true });
  await expect(recovery).toBeFocused();
  await expect(notice(page)).toHaveCount(0);
  expect(writes).toBe(0);
});

test('refresh recovers a rejected cursor and keeps the unread filter', async ({ page }) => {
  let rejected = 0;
  await page.route('**/backend/v1/admin/notifications?*', async (route) => {
    const { searchParams } = new URL(route.request().url());
    if (searchParams.get('unread') !== 'true') return route.continue();
    if (searchParams.has('cursor')) {
      rejected++;
      return route.fulfill({ status: 400, json: { message: 'Invalid notification cursor' } });
    }
    const response = await route.fetch();
    return route.fulfill({
      response,
      json: { ...(await response.json()), nextCursor: 'expired-cursor' },
    });
  });
  await openInbox(page);
  await page.getByRole('button', { name: 'Непрочитані', exact: true }).click();
  await page.getByRole('button', { name: 'Далі', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Сповіщення недоступні');
  await expect(notice(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Оновити', exact: true }).click();
  await expect(notice(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Непрочитані', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(bell(page, 1)).toBeVisible();
  expect(rejected).toBe(1);
});

test('reconnect rechecks permissions before showing Inbox content', async ({ page, context }) => {
  await openInbox(page);
  await context.setOffline(true);
  await expect(notice(page)).toHaveCount(0);
  await expect(bell(page, 1)).toHaveCount(0);

  expect((await page.request.post('/backend/__fixture/revoke-inbox')).status()).toBe(204);
  const pending = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith('/notifications/unread-count'),
  );
  await context.setOffline(false);

  expect((await pending).status()).toBe(403);
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'Доступ до сповіщень змінився',
  );
  await expect(notice(page)).toHaveCount(0);
  await expect(bell(page, 1)).toHaveCount(0);
});
