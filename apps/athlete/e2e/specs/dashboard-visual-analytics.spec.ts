import { expect, test } from '@playwright/test';

import { mockVisualDashboardAnalytics } from '../support/mock-visual-dashboard-analytics';

test('synthetic visual dashboard analytics render a graph and record count', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockVisualDashboardAnalytics(page);
  await page.goto('/login');
  await page.getByLabel('Електронна пошта').fill('athlete@example.test');
  await page.getByLabel('Пароль').fill('TestPassword123!');
  await page.getByRole('button', { name: 'Увійти' }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(
    page.locator('[aria-labelledby="dashboard-volume-heading"] [role="img"]'),
  ).toBeVisible();
  await expect(page.getByText('3', { exact: true })).toBeVisible();
  // Next.js Dev Tools announces the page title outside <main> in dev mode.
  // Only an alert in the actual dashboard content signals an error state.
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
});

for (const [width, height, locale, theme, name] of [
  [360, 800, 'uk', 'light', 'Відкрити мої програми'],
  [1440, 900, 'en', 'dark', 'Open my programs'],
] as const) {
  test(`dashboard shortcuts support keyboard navigation at ${width}px in ${locale} (${theme})`, async ({
    page,
    baseURL,
  }) => {
    const url = new URL('/', baseURL).href;
    await page.context().addCookies([
      { name: 'gym-locale', value: locale, url },
      { name: 'ovranto-theme', value: theme, url },
    ]);
    await page.setViewportSize({ width, height });
    await mockVisualDashboardAnalytics(page);
    const login = await page.request.post('/backend/v1/auth/login', {
      data: { email: 'athlete@example.test', password: 'TestPassword123!' },
    });
    expect(login.ok()).toBe(true);
    await page.goto('/dashboard');
    await expect(
      page.locator('[aria-labelledby="dashboard-volume-heading"] [role="img"]'),
    ).toBeVisible();
    const programs = page.getByRole('main').getByRole('link', { name, exact: true });
    await expect(programs).toBeInViewport({ ratio: 1 });
    await page.locator('main [aria-labelledby="dashboard-next-step"] a').last().focus();
    await page.keyboard.press('Tab');
    await expect(programs).toBeFocused();
    await page.addStyleTag({ content: 'html {font-size: 150% !important}' });
    const grid = page.locator('[aria-labelledby="dashboard-shortcuts"]');
    expect(await grid.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/athlete\/programs$/);
  });
}
