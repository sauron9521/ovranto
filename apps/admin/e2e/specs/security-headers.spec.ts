import { expect, test } from '@playwright/test';

test('Admin sign-in keeps framing blocked while the resource policy only reports', async ({
  page,
}) => {
  const response = await page.goto('/sign-in');
  expect(response?.ok()).toBe(true);
  const headers = response?.headers();
  expect(headers).toMatchObject({
    'content-security-policy': "frame-ancestors 'none'",
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex, nofollow',
    'x-content-type-options': 'nosniff',
  });
  expect(headers?.['content-security-policy-report-only']).toContain("default-src 'self'");
  expect(headers?.['reporting-endpoints']).toBeUndefined();
  expect(headers?.['x-powered-by']).toBeUndefined();
  // Deliberately trigger a harmless inline style report after navigation.
  await page.evaluate(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      if (
        event.disposition === 'report' &&
        event.blockedURI === 'inline' &&
        event.effectiveDirective === 'style-src-elem'
      ) {
        performance.mark('admin-style-report');
      }
    });
    const probe = document.createElement('style');
    probe.textContent = ':root { --admin-policy-test: allowed; }';
    document.head.append(probe);
  });
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName('admin-style-report').length))
    .toBeGreaterThan(0);
  await expect(page.locator('html')).toHaveCSS('--admin-policy-test', 'allowed');
  await expect(page.locator('input[type=password]')).toBeVisible();
});
