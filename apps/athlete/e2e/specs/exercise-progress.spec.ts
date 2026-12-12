import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeWcagViolations } from '../support/axe-wcag';

const id = '00000000-0000-4000-8000-000000000151';
const endpoint = '/backend/v1/workout-analytics/exercises/' + id;
const route = '/exercises/' + id + '/progress';
const counts = { workoutCount: 1, completedSets: 3, strengthReps: 24, strengthVolumeKg: 1000 };
const daily = [
  { ...counts, date: '2026-11-01', bestWeightKg: 60 },
  { ...counts, date: '2026-11-02', bestWeightKg: null },
  { ...counts, date: '2026-11-05', bestWeightKg: 62.5 },
];
const summary = {
  exerciseId: id,
  name: 'Bench press',
  range: '30d',
  from: '2026-10-07T00:00:00Z',
  asOf: '2026-11-05T20:00:00Z',
  workoutCount: 3,
  completedSets: 9,
  strengthReps: 72,
  strengthVolumeKg: 3000,
  bestWeightKg: 62.5,
  daily,
};
async function login(page: Page, url: string, locale = 'en') {
  const response = await page.request.post('/backend/v1/auth/login', {
    data: { email: 'athlete@example.test', password: 'TestPassword123!' },
  });
  expect(response.ok()).toBe(true);
  await page.context().addCookies([
    { name: 'gym-locale', value: locale, url },
    { name: 'ovranto-theme', value: locale === 'uk' ? 'dark' : 'light', url },
  ]);
}

test('exercise detail opens progress, shows UTC history and requests exact sets on demand', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await login(page, new URL('/', baseURL).href);
  await page.route('**/backend/v1/exercises/' + id, (route) =>
    route.fulfill({
      json: {
        id,
        name: 'Bench press',
        source: 'GLOBAL',
        exerciseType: 'STRENGTH',
        isArchived: false,
        muscleGroups: [],
        equipment: [],
      },
    }),
  );
  let reads = 0;
  await page.route('**' + endpoint + '?*', (route) => route.fulfill({ json: summary }));
  await page.route('**' + endpoint + '/previous-sets', (route) => {
    reads++;
    return route.fulfill({
      json: {
        exerciseId: id,
        workoutCompletedAt: '2026-11-05T20:00:00Z',
        sets: [{ setNumber: 1, setType: 'WORKING', actualReps: 8, actualWeightKg: 0 }],
      },
    });
  });
  await page.goto('/exercises/' + id);
  await page.getByRole('link', { name: 'Exercise progress' }).click();
  await expect(page).toHaveURL(new RegExp(route + '$'));
  await expect(page.getByText(/Change between/)).toContainText('+2.5 kg');
  await expect(page.locator('main time').first()).toHaveAttribute('datetime', '2026-11-05');
  await expect(page.locator('main li strong')).toHaveText(['62.5 kg', '—', '60 kg']);
  expect(reads).toBe(0);
  const button = page.getByRole('button', { name: /Latest workout/ });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('0 kg · Reps: 8')).toBeVisible();
  expect(reads).toBe(1);
  await expectNoAxeWcagViolations(page);
  await page.addStyleTag({ content: 'html{font-size:150% !important}' });
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('Ukrainian progress clears earlier results on range errors and never displays upstream messages', async ({
  page,
  baseURL,
}) => {
  await login(page, new URL('/', baseURL).href, 'uk');
  let attempts = 0;
  await page.route('**' + endpoint + '?*', (route) => {
    const range = new URL(route.request().url()).searchParams.get('range');
    if (range === '30d') return route.fulfill({ json: summary });
    if (range === '90d') return route.fulfill({ status: 403, json: { message: 'private-error' } });
    if (++attempts === 1) return route.fulfill({ status: 429, json: { message: 'private-error' } });
    return route.fulfill({
      json: {
        ...summary,
        range,
        daily: [],
        workoutCount: 0,
        completedSets: 0,
        strengthReps: 0,
        strengthVolumeKg: 0,
        bestWeightKg: null,
      },
    });
  });
  await page.goto(route);
  await expect(page.getByText('Bench press')).toBeVisible();
  await page.getByRole('button', { name: '7 днів' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Забагато запитів');
  await expect(page.getByText('Bench press')).toHaveCount(0);
  await expect(page.getByText('private-error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Спробувати ще раз' }).click();
  await expect(page.getByText(/За цей період немає/)).toBeVisible();
  expect(attempts).toBe(2);
  await page.getByRole('button', { name: '90 днів', exact: true }).click();
  await expect(page.getByText('Аналітика доступна лише атлетам.')).toBeVisible();
  await expect(page.getByText('private-error')).toHaveCount(0);
});

test('expired progress request clears the page and returns to login', async ({ page, baseURL }) => {
  await login(page, new URL('/', baseURL).href);
  await page.route('**' + endpoint + '?*', (route) =>
    route.fulfill({ status: 401, json: { message: 'private-error' } }),
  );
  await page.goto(route);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('private-error')).toHaveCount(0);
});

test('completed workouts link by exercise ID and longer histories expand without extra queries', async ({
  page,
  baseURL,
}) => {
  await login(page, new URL('/', baseURL).href);
  const workoutId = '00000000-0000-4000-8000-000000000331';
  await page.route('**/backend/v1/workouts/' + workoutId, (route) =>
    route.fulfill({
      json: {
        id: workoutId,
        title: 'Strength',
        status: 'COMPLETED',
        completedAt: summary.asOf,
        startedAt: summary.from,
        scheduledAt: null,
        notes: null,
        exercises: [
          {
            id: 'occurrence',
            exerciseId: id,
            exerciseNameSnapshot: 'Bench press',
            exerciseTypeSnapshot: 'STRENGTH',
            sets: [],
            notes: null,
          },
        ],
      },
    }),
  );
  let requests = 0;
  await page.route('**' + endpoint + '?*', (route) => {
    requests++;
    const daily = Array.from({ length: 9 }, (_, i) => ({
      ...counts,
      date: '2026-10-2' + i,
      bestWeightKg: null,
      strengthVolumeKg: 0,
    }));
    return route.fulfill({
      json: {
        ...summary,
        daily,
        bestWeightKg: null,
        strengthVolumeKg: 0,
        workoutCount: 9,
        completedSets: 27,
        strengthReps: 216,
      },
    });
  });
  await page.goto('/workouts/' + workoutId);
  const link = page.getByRole('link', { name: /Exercise progress.*Bench press/ });
  await expect(link).toHaveAttribute('href', route);
  await link.click();
  await expect(page.getByText(/No weight recorded/)).toBeVisible();
  await expect(page.locator('main time')).toHaveCount(7);
  // Development mounts can abort a read before the first successful response.
  const beforeExpansion = requests;
  await page.getByRole('button', { name: 'Show all days' }).click();
  await expect(page.locator('main time')).toHaveCount(9);
  expect(requests).toBe(beforeExpansion);
});
