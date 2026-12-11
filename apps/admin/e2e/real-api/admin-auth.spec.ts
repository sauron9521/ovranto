import { expect, test, type Page } from '@playwright/test';

const origin = 'http://localhost:3320';
const email = 'admin-browser-fixture@example.test';
const password = 'AdminBrowserOnly123!';

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.locator('#admin-email').fill(email);
  await page.locator('#admin-password').fill(password);
  await page.locator('button[type=submit]').click();
  await expect(page).toHaveURL(origin + '/');
}

async function ordinaryLogin(page: Page) {
  const status = await page.evaluate(
    async (data) => {
      const response = await fetch('/backend/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(data),
      });
      return response.status;
    },
    { email, password },
  );
  expect(status).toBe(200);
}

/**
 * Keep login and session verification within the real API's shared
 * loopback quotas. The second browser opens the inbox directly after login.
 */
test('real Nest + PostgreSQL + Next Admin cookie lifecycle across two browsers', async ({
  browser,
}) => {
  const first = await browser.newContext();
  const second = await browser.newContext();
  try {
    const owner = await first.newPage();
    const other = await second.newPage();

    expect((await owner.request.get('/backend/v1/admin/trainer-applications')).status()).toBe(401);
    await signIn(owner); // Admin sign-in 1/3.
    const metrics = owner.getByRole('region', { name: 'Показники платформи' });
    const snapshot = await owner.request.get('/backend/v1/admin/dashboard/metrics');
    expect(snapshot.status()).toBe(200);
    const { registrations, workouts, workoutParticipants } = await snapshot.json();
    await expect(metrics.getByText('Нові реєстрації').locator('..').locator('dd')).toHaveText(
      String(registrations.total),
    );
    await expect(metrics.getByText('Створено тренувань').locator('..').locator('dd')).toHaveText(
      String(workouts.created.total),
    );
    await expect(
      metrics.getByText('Атлети, які завершили тренування за 30 днів').locator('..').locator('dd'),
    ).toHaveText(String(workoutParticipants.last30Days));
    await expect(metrics.getByRole('button', { name: 'Оновити показники' })).toBeVisible();
    const bell = owner.getByRole('link', { name: 'Непрочитані сповіщення: 1' });
    await expect(bell).toBeVisible();
    await bell.click();
    await expect(
      owner.getByRole('heading', { name: 'Заявка тренера потребує розгляду' }),
    ).toBeVisible();
    await expect(owner.getByRole('button', { name: 'Вийти', exact: true })).toBeVisible();
    await expect(owner.locator('main')).not.toContainText('Private browser fixture note');
    await expect(owner.locator('main')).not.toContainText('admin-browser-applicant@example.test');
    const read = owner.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        /^\/backend\/v1\/admin\/notifications\/[^/]+\/read$/.test(new URL(response.url()).pathname),
    );
    await owner.getByRole('button', { name: 'Позначити прочитаним', exact: true }).click();
    expect((await read).status()).toBe(200);
    await expect(owner.getByRole('link', { name: 'Непрочитані сповіщення: 0' })).toBeVisible();
    await expect(
      owner.getByRole('heading', { name: 'Заявка тренера потребує розгляду' }),
    ).toBeVisible();
    await owner.getByRole('button', { name: 'Непрочитані', exact: true }).click();
    await expect(owner.getByText('Немає сповіщень для перегляду.')).toBeVisible();

    const queueLink = owner.getByRole('link', { name: 'Відкрити чергу заявок тренерів' });
    await queueLink.focus();
    await expect(queueLink).toBeFocused();
    await owner.keyboard.press('Enter');
    await expect(owner).toHaveURL(origin + '/trainer-applications');
    await expect(owner.getByRole('heading', { name: 'Заявки тренерів' })).toBeVisible();
    await expect(owner.getByText('Заявок на розгляді: 1')).toBeVisible();
    await expect(owner.getByText('Private browser fixture note')).toBeVisible();
    await expect(owner.locator('main')).not.toContainText('admin-browser-applicant@example.test');

    const adminCookie = (await first.cookies(origin)).find(
      (entry) => entry.name === '__Host-admin-sid',
    );
    expect(adminCookie).toMatchObject({
      domain: 'localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    });
    expect(
      (await first.cookies('http://127.0.0.1:3321')).some(
        (entry) => entry.name === '__Host-admin-sid',
      ),
    ).toBe(false);
    expect((await owner.request.get('/backend/admin/users?page=1&limit=20')).status()).toBe(200);
    expect((await owner.request.get('/backend/users/me')).status()).toBe(401);

    const foreign = 'https://untrusted-admin.example.test';
    expect(
      (
        await owner.request.get('/backend/admin/users?page=1&limit=20', {
          headers: { origin: foreign },
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await owner.request.get('/backend/admin/users?page=1&limit=20', {
          headers: { referer: foreign + '/bad' },
        })
      ).status(),
    ).toBe(403);

    await ordinaryLogin(owner);
    expect((await owner.request.get('/backend/users/me')).status()).toBe(200);
    expect((await first.cookies(origin)).map((entry) => entry.name)).toEqual(
      expect.arrayContaining(['__Host-sid', '__Host-admin-sid']),
    );

    const otherLogin = await other.request.post('/backend/v1/auth/admin-login', {
      headers: { origin },
      data: { email, password },
    });
    expect(otherLogin.status()).toBe(200); // Admin sign-in 2/3 in another context.
    await other.goto('/notifications');
    await expect(
      other.getByRole('heading', { name: 'Заявка тренера потребує розгляду' }),
    ).toBeVisible();

    expect((await other.request.get('/backend/admin/users?page=1&limit=20')).status()).toBe(200);

    // Sign out directly from the review queue.
    const [signedOut] = await Promise.all([
      owner.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname === '/backend/v1/auth/admin-sign-out',
      ),
      owner.getByRole('button', { name: 'Вийти', exact: true }).click(),
    ]);
    expect(signedOut.status()).toBe(204);
    await expect(owner).toHaveURL(origin + '/sign-in');
    await expect(owner.getByRole('heading', { name: 'Вхід адміністратора' })).toBeVisible();
    expect((await first.cookies(origin)).some((entry) => entry.name === '__Host-admin-sid')).toBe(
      false,
    );
    expect((await owner.request.get('/backend/users/me')).status()).toBe(200);
    expect((await owner.request.get('/backend/admin/users?page=1&limit=20')).status()).toBe(401);
    expect((await other.request.get('/backend/admin/users?page=1&limit=20')).status()).toBe(200);

    await signIn(owner); // Admin sign-in 3/3.
    const revoke = await owner.request.post('/backend/auth/admin-sessions/revoke-all');
    expect(revoke.status()).toBe(204);
    expect((await owner.request.get('/backend/admin/users?page=1&limit=20')).status()).toBe(401);
    expect((await other.request.get('/backend/admin/users?page=1&limit=20')).status()).toBe(401);
    expect((await owner.request.get('/backend/users/me')).status()).toBe(200);
    await other.getByRole('button', { name: 'Оновити', exact: true }).click();
    await expect(other.getByRole('main').getByRole('alert')).toContainText(
      'потрібна окрема адміністративна сесія',
    );
    await expect(
      other.getByRole('heading', { name: 'Заявка тренера потребує розгляду' }),
    ).toHaveCount(0);
    const signInLink = other.getByRole('link', { name: 'Увійти', exact: true });
    await signInLink.click();
    await expect(other).toHaveURL(origin + '/sign-in');
    await expect(other.getByRole('heading', { name: 'Вхід адміністратора' })).toBeVisible();

    const deniedQueue = await other.goto('/trainer-applications');
    expect(deniedQueue?.headers()['cache-control']).toContain('no-store');
    await expect(other.getByRole('main').getByRole('alert')).toContainText(
      'потрібна окрема адміністративна сесія',
    );
    await expect(other.getByRole('button', { name: 'Вийти', exact: true })).toHaveCount(0);
    await expect(other.getByText('Private browser fixture note')).toHaveCount(0);
    await expect(other.getByText('Заявок на розгляді:', { exact: false })).toHaveCount(0);
    await expect(signInLink).toHaveAttribute('href', '/sign-in');
  } finally {
    await first.close();
    await second.close();
  }
});
