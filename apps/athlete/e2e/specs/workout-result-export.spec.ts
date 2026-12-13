import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';

const id = '00000000-0000-4000-8000-000000000301';
const owner = '00000000-0000-4000-8000-000000000001';
const path = '/workouts/' + id;
const api = '**/backend/v1' + path;
const payload = {
  schemaVersion: 1,
  text: 'Workout: One\nPress\n1. 5 reps · 80.25 kg',
  workout: {
    title: 'One',
    completedAt: '2026-12-10T09:00:00.000Z',
    exercises: [
      {
        name: 'Press',
        sets: [
          {
            setNumber: 1,
            actualReps: 5,
            actualWeightKg: '80.25',
            actualDurationSeconds: null,
            actualDistanceMeters: null,
            rpe: null,
            rir: 0,
          },
        ],
      },
    ],
  },
};
async function open(page: Page, baseURL: string | undefined, locale = 'en', status = 'COMPLETED') {
  const login = await page.request.post('/backend/v1/auth/login', {
    data: { email: 'athlete@example.test', password: 'TestPassword123!' },
  });
  expect(login.ok()).toBeTruthy();
  await page
    .context()
    .addCookies([{ name: 'gym-locale', value: locale, url: new URL('/', baseURL).href }]);
  await page.route(api, (route) =>
    route.fulfill({
      json: {
        id,
        title: 'One',
        athleteId: owner,
        status,
        notes: 'Private note',
        exercises: [],
        scheduledAt: null,
        startedAt: null,
        completedAt: payload.workout.completedAt,
      },
    }),
  );
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'One', exact: true })).toBeVisible();
}

test('previews only on request and copies, shares and downloads actual results', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 360, height: 812 });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      value: async ({ text }: ShareData) => {
        document.body.dataset.shared = text;
      },
    });
  });
  let requests = 0;
  await page.route(api + '/export?*', (route) => {
    requests++;
    expect(new URL(route.request().url()).searchParams.get('locale')).toBe('en');
    return route.fulfill({
      json: {
        ...payload,
        workout: { ...payload.workout, notes: 'Private note', athleteId: owner },
      },
    });
  });
  await open(page, baseURL);
  expect(requests).toBe(0);
  await page.getByRole('button', { name: 'Export results' }).click();
  const panel = page.getByRole('region', { name: 'Export results' });
  await expect(panel.locator('pre')).toHaveText(payload.text);
  await panel.getByRole('button', { name: 'Copy text' }).click();
  await expect(page.getByText('Text copied.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(payload.text);
  await panel.getByRole('button', { name: 'Share text' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-shared', payload.text);
  for (const format of ['JSON', 'TXT']) {
    const waiting = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Download ' + format }).click();
    const file = await waiting;
    expect(file.suggestedFilename()).toBe(
      'ovranto-workouts-result-2026-12-10.' + format.toLowerCase(),
    );
    const content = await readFile(await file.path(), 'utf8');
    if (format === 'JSON') expect(JSON.parse(content)).toEqual(payload);
    else expect(content).toBe(payload.text);
  }
  expect(requests).toBe(1);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(panel).toHaveCount(0);
});
test('hides the action on planned workouts', async ({ page, baseURL }) => {
  await open(page, baseURL, 'uk', 'PLANNED');
  await expect(page.getByRole('button', { name: 'Експорт результатів' })).toHaveCount(0);
});
test('an account change during a Ukrainian export hides both the result and the previous detail', async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL, 'uk');
  await page.route(api + '/export?*', (route) => {
    expect(new URL(route.request().url()).searchParams.get('locale')).toBe('uk');
    return route.fulfill({ json: payload });
  });
  await page.route('**/backend/v1/users/me', (route) => route.fulfill({ json: { id: 'changed' } }));
  await page.getByRole('button', { name: 'Експорт результатів' }).click();
  await expect(page.locator('main [role=alert]')).toBeVisible();
  await expect(page.getByText('Private note')).toHaveCount(0);
  await expect(page.locator('main pre')).toHaveCount(0);
});
