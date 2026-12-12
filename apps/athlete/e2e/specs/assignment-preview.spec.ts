import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const athleteId = '00000000-0000-4000-8000-000000000001';
const id = randomUUID(),
  versionId = randomUUID(),
  workoutId = randomUUID(),
  running = randomUUID();
const exerciseId = randomUUID();
const history = { title: 'Session', scheduledAt: null, startedAt: null, completedAt: null };
const program = {
  id,
  athleteId,
  versionId,
  status: 'ACTIVE',
  trainerAthlete: { athleteId, status: 'ACTIVE' },
  version: {
    id: versionId,
    version: 2,
    status: 'PUBLISHED',
    title: 'Strength',
    description: null,
    workouts: [
      {
        id: randomUUID(),
        versionId,
        weekNumber: 3,
        dayNumber: 4,
        title: 'Session',
        notes: 'Third week',
        exercises: [],
      },
      {
        id: workoutId,
        versionId,
        weekNumber: 1,
        dayNumber: 1,
        title: 'Session',
        notes: 'Warm up first',
        exercises: [
          {
            id: exerciseId,
            workoutId,
            exerciseNameSnapshot: 'Bench press',
            notes: 'Pause briefly',
            sets: [
              {
                id: randomUUID(),
                programExerciseId: exerciseId,
                setNumber: 1,
                setType: 'WORKING',
                plannedReps: 8,
                plannedWeightKg: '60.50',
                plannedDurationSeconds: null,
                plannedDistanceMeters: null,
                targetRpe: '8.5',
                targetRir: 0,
                restSeconds: 0,
                notes: 'Slow descent',
              },
            ],
          },
        ],
      },
    ],
  },
  workouts: [
    { ...history, id: randomUUID(), status: 'COMPLETED' },
    { ...history, id: running, status: 'IN_PROGRESS' },
  ],
};
const url = '/athlete/programs/' + id;
const api = '**/backend/v1/training-programs/assignments/' + id;

test('Athlete preview uses saved workout IDs, keyboard navigation and live access checks', async ({
  page,
  baseURL,
}) => {
  await page.goto(url);
  await expect(page).toHaveURL(/\/login$/);
  const login = await page.request.post('/backend/v1/auth/login', {
    data: { email: 'athlete@example.test', password: 'TestPassword123!' },
  });
  expect(login.ok()).toBe(true);
  await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: baseURL! }]);
  await page.setViewportSize({ width: 360, height: 800 });
  let status = 'ACTIVE';
  let denied = false;
  await page.route(api, (route) =>
    denied
      ? route.fulfill({ status: 403, json: {} })
      : route.fulfill({ json: { ...program, status } }),
  );
  await page.goto(url);
  await expect(page.getByRole('link', { name: 'Resume: Session' })).toHaveAttribute(
    'href',
    '/workouts/' + running,
  );
  const weeks = page.getByRole('combobox', { name: 'Select week' });
  await expect(weeks).toHaveValue('1');
  await expect(page.getByText(/Warm up first/)).toBeVisible();
  const schedule = page.getByRole('region', { name: 'Schedule' });
  await expect(schedule).toContainText('8 reps · 60.50 kg · RPE 8.5 · RIR 0 · Rest 0 s');
  await expect(schedule).toContainText('Pause briefly');
  await expect(schedule).toContainText('Slow descent');
  await weeks.press('ArrowDown');
  await expect(weeks).toHaveValue('3');
  await expect(page.getByText(/Third week/)).toBeVisible();
  await page.locator('summary').press('Enter');
  await expect(page.getByText(/Third week/)).toBeHidden();
  await page.locator('summary').press('Space');
  await expect(page.getByText(/Third week/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const plan = page.getByRole('button', { name: /Plan workout:/ });
  await expect(plan).toBeVisible();
  const refresh = page.getByRole('button', { name: 'Refresh details' });
  status = 'COMPLETED';
  await refresh.click();
  await expect(page.getByText(/Read only/)).toBeVisible();
  await expect(plan).toHaveCount(0);
  denied = true;
  await refresh.click();
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
  await expect(page.getByText('Strength')).toHaveCount(0);
  await expect(page.getByText('Session', { exact: true })).toHaveCount(0);
});
