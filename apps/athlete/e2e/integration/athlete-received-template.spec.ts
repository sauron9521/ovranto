import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://127.0.0.1:3200',
  backend = origin + '/backend/v1',
  library = origin + '/workouts/templates';
const password = 'BrowserTest123!';
test('Athlete reviews received content and recovers a lost application response without duplicate workouts', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const trainerContext = await browser.newContext();
  const reviewer = randomUUID(),
    relationshipId = randomUUID();
  const trainerEmail = randomUUID() + '@example.test',
    athleteEmail = randomUUID() + '@example.test';
  const trainerReg = await trainerContext.request.post(backend + '/auth/register', {
    headers: { origin },
    data: { email: trainerEmail, password },
  });
  expect(trainerReg.status()).toBe(201);
  const trainerId = (await trainerReg.json()).id as string;
  const athleteReg = await page.request.post(backend + '/auth/register', {
    headers: { origin },
    data: { email: athleteEmail, password },
  });
  expect(athleteReg.status()).toBe(201);
  const athleteId = (await athleteReg.json()).id as string;
  try {
    await withDisposableDatabase(async (db) => {
      await db.query(
        'INSERT INTO users (id,email,password_hash,role,updated_at) VALUES ($1,$2,$3,$4,NOW())',
        [reviewer, reviewer + '@example.test', 'no-usable-password', 'ADMIN'],
      );
      await db.query(
        'INSERT INTO trainer_profiles (id,user_id,is_active,approved_at,approved_by_id,updated_at) VALUES ($1,$2,TRUE,NOW(),$3,NOW())',
        [randomUUID(), trainerId, reviewer],
      );
      await db.query(
        'INSERT INTO trainer_athletes (id,trainer_id,athlete_id,initiated_by_id,status,updated_at) VALUES ($1,$2,$3,$2,$4,NOW())',
        [relationshipId, trainerId, athleteId, 'ACTIVE'],
      );
    });
    await trainerContext.clearCookies();
    const login = await trainerContext.request.post(backend + '/auth/login', {
      headers: { origin },
      data: { email: trainerEmail, password },
    });
    expect(login.status()).toBe(200);
    const catalog = await trainerContext.request.get(backend + '/exercises?search=bench&limit=20');
    expect(catalog.status()).toBe(200);
    const exercises = (await catalog.json()).data as Array<{ id: string; slug: string | null }>;
    const exercise = exercises.find((row) => row.slug === 'barbell-bench-press');
    expect(exercise).toBeDefined();
    const templateResponse = await trainerContext.request.post(backend + '/workout-templates', {
      headers: { origin },
      data: {
        title: 'Received strength session',
        notes: 'Reviewed plan',
        exercises: [
          {
            exerciseId: exercise!.id,
            sets: [{ plannedReps: 8, plannedWeightKg: 62.5, restSeconds: 0, targetRir: 0 }],
          },
        ],
      },
    });
    expect(templateResponse.status()).toBe(201);
    const source = await templateResponse.json();
    const grant = await trainerContext.request.post(backend + '/template-shares', {
      headers: { origin },
      data: { templateId: source.template.id, relationshipId, expectedRevision: source.revision },
    });
    expect(grant.status()).toBe(201);
    const share = (await grant.json()) as { id: string; revision: string };
    await page.context().clearCookies();
    await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: origin }]);
    await page.goto(library);
    await expect(page).toHaveURL(/\/login$/);
    const athleteLogin = await page.request.post(backend + '/auth/login', {
      headers: { origin },
      data: { email: athleteEmail, password },
    });
    expect(athleteLogin.status()).toBe(200);
    await page.goto(origin + '/workouts');
    await page.getByRole('link', { name: 'Received templates' }).click();
    await expect(page.getByRole('heading', { name: 'Received templates' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Not revoked' })).toBeVisible();
    await page.goto(library + '?page=10000');
    await expect(page.getByText('No items on this page. Return to a previous page.')).toBeVisible();
    await expect(page.getByText('No received templates.', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Previous' })).toHaveAttribute(
      'href',
      '/workouts/templates?page=1',
    );
    await page.getByRole('link', { name: 'Previous' }).click();
    await expect(page.getByRole('heading', { name: 'Not revoked' })).toBeVisible();
    await page.getByRole('link', { name: 'Review template' }).click();
    await expect(page.getByRole('heading', { name: 'Received strength session' })).toBeVisible();
    await expect(page.getByText('62.5', { exact: true })).toBeVisible();
    const keys: string[] = [];
    // Commit at the real API, then lose the first response in the browser.
    await page.route('**/backend/v1/workouts/from-shared-template', async (route) => {
      keys.push(route.request().headers()['idempotency-key']!);
      const actual = await route.fetch();
      expect(actual.status()).toBe(201);
      if (keys.length === 1) await route.abort();
      else await route.fulfill({ response: actual });
    });
    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Create workout', exact: true }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Result not confirmed');
    await page.reload();
    await page.getByRole('button', { name: 'Create workout', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Open workout' })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    const href = await page.getByRole('link', { name: 'Open workout' }).getAttribute('href');
    const workoutId = href!.split('/').at(-1)!;
    const workoutResponse = await page.request.get(backend + '/workouts/' + workoutId);
    expect(workoutResponse.status()).toBe(200);
    expect(await workoutResponse.json()).toMatchObject({
      id: workoutId,
      athleteId,
      status: 'PLANNED',
      programAssignmentId: null,
      exercises: [
        {
          exerciseId: exercise!.id,
          sets: [{ plannedReps: 8, plannedWeightKg: '62.5', restSeconds: 0, targetRir: 0 }],
        },
      ],
    });
    await withDisposableDatabase(async (db) => {
      const workouts = await db.query(
        'SELECT count(*)::int AS count FROM workouts WHERE athlete_id=$1',
        [athleteId],
      );
      const applications = await db.query(
        'SELECT count(*)::int AS count FROM workout_template_applications WHERE share_id=$1',
        [share.id],
      );
      expect(workouts.rows[0].count).toBe(1);
      expect(applications.rows[0].count).toBe(1);
    });
    const revoke = await trainerContext.request.delete(backend + '/template-shares/' + share.id, {
      headers: { origin },
    });
    expect(revoke.status()).toBe(200);
    await page.goto(library + '/' + share.id);
    await expect(page.getByRole('main').getByRole('alert')).toContainText(
      'Template or list unavailable.',
    );
    await expect(page.getByText('Received strength session', { exact: true })).toHaveCount(0);
    await page.goto(library);
    await expect(page.getByRole('heading', { name: 'Revoked', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Review template' })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    expect((await page.request.get(backend + '/workouts/' + workoutId)).status()).toBe(200);
  } finally {
    await trainerContext.close();
    await withDisposableDatabase(async (db) => {
      await db.query(
        'DELETE FROM workout_template_applications WHERE share_id IN (SELECT id FROM workout_template_shares WHERE trainer_id=$1)',
        [trainerId],
      );
      await db.query('DELETE FROM workouts WHERE athlete_id=$1', [athleteId]);
      await db.query('DELETE FROM workout_template_shares WHERE trainer_id=$1', [trainerId]);
      await db.query('DELETE FROM workout_templates WHERE owner_id=$1', [trainerId]);
      await db.query('DELETE FROM trainer_athletes WHERE id=$1', [relationshipId]);
      await db.query('DELETE FROM trainer_profiles WHERE user_id=$1', [trainerId]);
      await db.query('DELETE FROM users WHERE id IN ($1,$2,$3)', [trainerId, athleteId, reviewer]);
    });
  }
});
