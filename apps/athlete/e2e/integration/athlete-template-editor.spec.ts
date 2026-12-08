import { expect, test } from '@playwright/test';
import { register, login, origin } from '../support/real-api-accounts';

test('Athlete creates and edits a private template with revision-guarded saves', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const account = await register(page, 'browser-template-editor');
  await login(page, account.email, 'ATHLETE');
  await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: origin }]);
  const path = '/workouts/my-templates';
  const main = page.getByRole('main');
  await page.goto(path);
  await main.getByRole('link', { name: 'New template' }).click();
  await main.getByLabel('Template name').fill('Private strength');
  await main.getByLabel('Search exercises').fill('Barbell Bench Press');
  await main.getByRole('button', { name: 'Find exercises' }).click();
  await main
    .getByRole('button', { name: 'Add exercise: Barbell Bench Press', exact: true })
    .click();
  const set1 = main.getByRole('group', { name: 'Set 1', exact: true });
  await set1.getByLabel('Reps', { exact: true }).fill('8');
  await set1.getByLabel('Weight (kg)', { exact: true }).fill('62,5');
  await set1.getByLabel('RIR', { exact: true }).fill('0');
  await main.getByRole('button', { name: 'Duplicate set' }).click();
  await main
    .getByRole('group', { name: 'Set 2', exact: true })
    .getByLabel('Reps', { exact: true })
    .fill('6');
  const writes: string[] = [];
  page.on('request', (request) => {
    if (
      ['POST', 'PATCH'].includes(request.method()) &&
      new URL(request.url()).pathname.startsWith('/backend/v1/workout-templates')
    )
      writes.push(request.method());
  });
  const created = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' && res.url().endsWith('/backend/v1/workout-templates'),
  );
  await main.getByRole('button', { name: 'Save template' }).click();
  const creation = await created;
  expect(creation.status()).toBe(201);
  // Creation navigates to the editor. Chromium may discard the POST body
  // during navigation, so read persisted state through the authenticated API.
  await page.waitForURL(
    (url) => url.pathname.startsWith(path + '/') && url.pathname.endsWith('/edit'),
  );
  const templateId = new URL(page.url()).pathname.slice(path.length + 1, -'/edit'.length);
  expect(templateId).toMatch(/^[^/]+$/);
  const persisted = await page.request.get('/backend/v1/workout-templates/' + templateId);
  expect(persisted.status()).toBe(200);
  const initial = await persisted.json();
  expect(initial.template.id).toBe(templateId);
  expect(initial.template.exercises[0].sets).toMatchObject([
    { plannedReps: 8, plannedWeightKg: '62.5', targetRir: 0 },
    { plannedReps: 6, plannedWeightKg: '62.5', targetRir: 0 },
  ]);
  const detail = path + '/' + initial.template.id;
  await expect(page).toHaveURL(origin + detail + '/edit');
  await expect(set1.getByLabel('Weight (kg)', { exact: true })).toHaveValue('62.5');
  await main.getByLabel('Template name').fill('Revised strength');
  await set1.getByLabel('Reps', { exact: true }).fill('9');
  page.on('dialog', (dialog) => dialog.accept());
  const changed = page.waitForResponse(
    (res) =>
      res.request().method() === 'PATCH' &&
      res.url().endsWith('/workout-templates/' + initial.template.id),
  );
  await main.getByRole('button', { name: 'Save template' }).click();
  const response = await changed;
  expect(response.status()).toBe(200);
  const saved = await response.json();
  expect(saved.revision).not.toBe(initial.revision);
  await expect(main.getByRole('status')).toHaveText('Template saved.');
  await page.reload();
  await expect(set1.getByLabel('Reps', { exact: true })).toHaveValue('9');
  await main.getByLabel('Template name').fill('Local unsaved title');
  const external = await page.request.patch(
    '/backend/v1/workout-templates/' + initial.template.id,
    {
      headers: { origin },
      data: {
        expectedRevision: saved.revision,
        title: 'Concurrent title',
        notes: null,
        exercises: saved.template.exercises.map(
          (ex: {
            exerciseId: string;
            notes: string | null;
            sets: Array<{ plannedReps: number; plannedWeightKg: string; targetRir: number }>;
          }) => ({
            exerciseId: ex.exerciseId,
            notes: ex.notes,
            sets: ex.sets.map((set) => ({
              plannedReps: set.plannedReps,
              plannedWeightKg: Number(set.plannedWeightKg),
              targetRir: set.targetRir,
            })),
          }),
        ),
      },
    },
  );
  expect(external.status()).toBe(200);
  const conflict = page.waitForResponse(
    (res) =>
      res.request().method() === 'PATCH' &&
      res.url().endsWith('/workout-templates/' + initial.template.id),
  );
  await main.getByRole('button', { name: 'Save template' }).click();
  expect((await conflict).status()).toBe(409);
  await expect(main.getByLabel('Template name')).toHaveValue('Local unsaved title');
  await expect(main.getByRole('button', { name: 'Save template' })).toBeDisabled();
  expect(writes).toEqual(['POST', 'PATCH', 'PATCH']);
  await main.getByRole('link', { name: 'Review saved state' }).click();
  await expect(main.getByLabel('Template name')).toHaveValue('Concurrent title');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
