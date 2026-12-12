import { expect, test, type Page } from '@playwright/test';

async function signInEnglish(page: Page) {
  await page.goto('/login');
  await page.getByRole('combobox', { name: 'Мова' }).selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByLabel('Email address').fill('workouts-i18n@example.test');
  await page.getByLabel('Password').fill('TestPassword123!');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('English list uses localized filters, statuses, dates and empty states', async ({ page }) => {
  await signInEnglish(page);
  await page.goto('/workouts');
  await expect(page).toHaveTitle('My workouts | OVRANTO');
  await expect(page.getByRole('heading', { name: 'My workouts' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create workout' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Workout list' })).toBeVisible();
  await expect(page.getByText('Found: 2')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Workout list' }).getByText('Planned', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Workout list' }).getByText('Completed', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Nov.*2026/).first()).toBeVisible();
  const status = page.getByLabel('Status', { exact: true });
  await expect(status.locator('option')).toHaveText([
    'All workouts',
    'Planned',
    'In progress',
    'Completed',
    'Cancelled',
  ]);
  await status.selectOption('CANCELLED');
  await expect(page.getByRole('heading', { name: 'No workouts found' })).toBeVisible();
  await expect(page.getByText('No workouts match this status. Try another filter.')).toBeVisible();
  await page.getByRole('button', { name: 'All workouts' }).click();
  await expect(status).toHaveValue('ALL');
  await expect(page.getByRole('region', { name: 'Workout list' })).toBeVisible();
});

test('English list rate limiting hides backend payload and permits explicit retry', async ({
  page,
}) => {
  await signInEnglish(page);
  await page.goto('/workouts');
  await expect(page.getByText('Found: 2')).toBeVisible();
  let requests = 0;
  await page.route('**/backend/v1/workouts**', (route) => {
    requests += 1;
    if (requests === 1) {
      return route.fulfill({
        status: 429,
        json: { message: 'SECRET_DO_NOT_RENDER' },
      });
    }
    return route.continue();
  });
  await page.getByLabel('Status', { exact: true }).selectOption('CANCELLED');
  await expect(page.locator('main [role="alert"]')).toContainText(
    'Too many requests. Try again later.',
  );
  await expect(page.getByText('SECRET_DO_NOT_RENDER')).toHaveCount(0);
  expect(requests).toBe(1);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Found: 0')).toBeVisible();
  expect(requests).toBe(2);
});

test('English list pagination keeps accessible navigation and source workout titles intact', async ({
  page,
}) => {
  await signInEnglish(page);
  await page.route('**/backend/v1/workouts**', (route) => {
    const requestUrl = new URL(route.request().url());
    const pageNumber = Number(requestUrl.searchParams.get('page') ?? 1);
    return route.fulfill({
      status: 200,
      json: {
        data: [
          {
            id:
              pageNumber === 1
                ? '00000000-0000-4000-8000-000000000101'
                : '00000000-0000-4000-8000-000000000102',
            title: pageNumber === 1 ? 'Жим лежачи' : 'Присідання',
            status: 'PLANNED',
            scheduledAt: '2026-11-15T10:00:00.000Z',
            exerciseCount: 2,
          },
        ],
        meta: { total: 11, page: pageNumber, limit: 10, totalPages: 2 },
      },
    });
  });
  await page.goto('/workouts');
  const nav = page.getByRole('navigation', { name: 'Workout pages' });
  await expect(nav).toContainText('Page 1 of 2');
  await expect(page.getByRole('heading', { name: 'Жим лежачи' })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Back' })).toBeDisabled();
  await nav.getByRole('button', { name: 'Next' }).click();
  await expect(nav).toContainText('Page 2 of 2');
  await expect(page.getByRole('heading', { name: 'Присідання' })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Next' })).toBeDisabled();
});

test('history preserves its status filter when an older API returns 404 on v1', async ({
  page,
}) => {
  await signInEnglish(page);
  await page.route('**/backend/v1/workouts?**', (route) =>
    route.fulfill({ status: 404, json: { message: 'Not found' } }),
  );
  await page.goto('/workouts');
  await expect(page.getByText('Found: 2')).toBeVisible();
  await page.getByLabel('Status', { exact: true }).selectOption('COMPLETED');
  await expect(page.getByText('Found: 1')).toBeVisible();
});

test('calendar agenda and month grid preserve chronological sessions and local dates', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signInEnglish(page);
  const title = 'Training'.repeat(14);
  await page.route('**/backend/v1/workouts**', async (route) => {
    const from = new URL(route.request().url()).searchParams.get('scheduledFrom');
    if (!from) return route.continue();
    const start = new Date(from);
    const data = [16, 8].map((hour) => {
      const date = new Date(start.getTime() + hour * 3_600_000);
      return {
        id: String(hour),
        title: hour === 8 ? title : 'Afternoon',
        status: 'CANCELLED',
        scheduledAt: date.toISOString(),
        completedAt: null,
      };
    });
    return route.fulfill({
      json: { data, meta: { page: 1, totalPages: 1, total: 2, limit: 100 } },
    });
  });
  await page.goto('/workouts/calendar');
  const calendar = page.getByRole('group', { name: /Workout calendar:/ });
  const sessions = calendar.getByRole('link');
  await expect(sessions).toHaveCount(2);
  await expect(sessions.first()).toHaveAttribute('href', '/workouts/8');
  await expect(sessions.first()).toContainText(title);
  await expect(sessions.last()).toContainText('Cancelled');
  await expect(calendar.locator('[role="group"]:visible')).toHaveCount(1);
  await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const reset = page.getByRole('button', { name: /this month/i });
  await expect(reset).toBeDisabled();
  const initial = await calendar.getAttribute('aria-label');
  if (!initial) throw new Error('Missing calendar month label');
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(calendar).not.toHaveAttribute('aria-label', initial);
  await reset.click();
  await expect(calendar).toHaveAttribute('aria-label', initial);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(calendar.getByText('Mon', { exact: true })).toBeVisible();
  await expect(sessions).toHaveCount(2);
  await expect(sessions.first()).toHaveAttribute('href', '/workouts/8');
});

test('Ukrainian calendar keeps empty months navigable by keyboard', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const url = new URL('/', baseURL).href;
  await page.context().addCookies([
    { name: 'gym-locale', value: 'uk', url },
    { name: 'ovranto-theme', value: 'dark', url },
  ]);
  const login = await page.request.post('/backend/v1/auth/login', {
    data: { email: 'athlete@example.test', password: 'TestPassword123!' },
  });
  expect(login.ok()).toBe(true);
  await page.route('**/backend/v1/workouts**', (route) =>
    route.fulfill({ json: { data: [], meta: { page: 1, totalPages: 0, total: 0, limit: 100 } } }),
  );
  await page.goto('/workouts/calendar');
  const empty = page.getByText('На цей місяць немає запланованих тренувань.');
  await expect(empty).toBeVisible();
  const previous = page.getByRole('button', { name: 'Попередній місяць' });
  await previous.focus();
  await page.keyboard.press('Enter');
  const reset = page.getByRole('button', { name: /цього місяця/i });
  await expect(reset).toBeEnabled();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(reset).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(reset).toBeDisabled();
  await expect(empty).toBeVisible();
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
