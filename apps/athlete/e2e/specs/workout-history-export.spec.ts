import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const owner = '00000000-0000-4000-8000-000000000001';
const rows = Array.from({ length: 21 }, (_, index) => ({
  id: '00000000-0000-4000-8000-' + String(101 - index).padStart(12, '0'),
  athleteId: owner,
  title: index === 20 ? '=останнє' : 'Session ' + index,
  status: 'COMPLETED',
  completedAt: index === 20 ? null : '2026-12-10T10:00:00Z',
  notes: 'DO_NOT_SHARE',
  programAssignmentId: 'DO_NOT_SHARE',
  scheduledAt: null,
  exercises: [
    {
      exerciseNameSnapshot: 'Press, "A"',
      sets: [
        {
          setNumber: 1,
          status: 'COMPLETED',
          actualReps: 8,
          actualWeightKg: '82.50',
          actualDurationSeconds: null,
          actualDistanceMeters: null,
          rpe: '8.5',
          rir: 0,
          plannedReps: 12,
          notes: 'DO_NOT_SHARE',
        },
      ],
    },
  ],
}));

async function open(page: Page, baseURL: string | undefined, locale: 'uk' | 'en') {
  const login = await page.request.post('/backend/v1/auth/login', {
    data: { email: 'athlete@example.test', password: 'TestPassword123!' },
  });
  expect(login.ok()).toBeTruthy();
  await page
    .context()
    .addCookies([{ name: 'gym-locale', value: locale, url: new URL('/', baseURL).href }]);
  await page.goto('/workouts');
  await expect(page.locator('main article').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /CSV/ })).toHaveCount(0);
  await page.locator('#workout-status').selectOption('COMPLETED');
  await expect(page.getByRole('button', { name: /CSV/ })).toBeVisible();
}

test('downloads all completed workouts, even from the second visible page', async ({
  page,
  baseURL,
}) => {
  const pages: number[] = [];
  await page.route('**/backend/v1/workouts?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get('status') !== 'COMPLETED') return route.continue();
    const take = Number(query.get('limit'));
    const number = Number(query.get('page'));
    const skip = (number - 1) * take;
    if (query.get('view') === 'full') {
      expect(query.get('sort')).toBe('completedAtDesc');
      expect(take).toBe(20);
      pages.push(number);
    }
    return route.fulfill({
      json: {
        data: rows.slice(skip, skip + take),
        meta: { total: rows.length, skip, take, totalPages: Math.ceil(rows.length / take) },
      },
    });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, baseURL, 'uk');
  await page.getByRole('button', { name: 'Далі', exact: true }).click();
  await expect(page.getByText('Session 10', { exact: true })).toBeVisible();
  expect(pages).toEqual([]);
  for (const format of ['JSON', 'CSV']) {
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Завантажити ' + format }).click();
    const file = await waiting;
    expect(file.suggestedFilename()).toMatch(/^ovranto-workouts-\d{4}-\d\d-\d\d\.(json|csv)$/);
    const content = await readFile(await file.path(), 'utf8');
    expect(content).not.toContain('DO_NOT_SHARE');
    expect(content).not.toContain(owner);
    expect(content).not.toContain('plannedReps');
    if (format === 'JSON') {
      const data = JSON.parse(content);
      expect(data.schemaVersion).toBe(1);
      expect(data.workouts).toHaveLength(21);
      expect(data.workouts.at(-1)).toMatchObject({ title: '=останнє', completedAt: null });
      expect(data.workouts[0].exercises[0].sets[0]).toMatchObject({
        actualWeightKg: '82.50',
        rir: 0,
      });
    } else {
      expect(content.startsWith('\uFEFFschemaVersion,exportedAtUtc,')).toBeTruthy();
      expect(content.split('\r\n')).toHaveLength(23);
      expect(content).toContain(`21,"'=останнє",,1,"Press, ""A""",1,8,"82.50",,,"8.5",0`);
    }
  }
  expect(pages).toEqual([1, 2, 1, 2]);
  await expect(page.getByText('Session 10', { exact: true })).toBeVisible();
});

test('cancel and revoked access prevent downloads and hide stale results', async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL, 'en');
  let downloads = 0;
  page.on('download', () => downloads++);
  const pending = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route('**/backend/v1/workouts?*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('view') !== 'full') return route.continue();
    if (++attempts === 1) {
      await pending.promise;
      return route.fulfill({
        json: { data: rows.slice(0, 1), meta: { take: 20, total: 1, skip: 0, totalPages: 1 } },
      });
    }
    return route.fulfill({ status: 403, json: { message: 'DO_NOT_RENDER' } });
  });
  const request = page.waitForRequest((r) => r.url().includes('view=full'));
  await page.getByRole('button', { name: 'Download JSON' }).click();
  await request;
  await expect(page.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel export' }).click();
  pending.resolve();
  await page.getByRole('button', { name: 'Download CSV' }).click();
  await expect(page.getByText('You are not allowed to view these workouts.')).toBeVisible();
  await expect(page.locator('main article')).toHaveCount(0);
  await expect(page.getByText('DO_NOT_RENDER')).toHaveCount(0);
  expect(downloads).toBe(0);
});
