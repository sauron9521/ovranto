import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const programs = origin + '/workspace/programs';
const password = 'BrowserTest123!';

test('Trainer Web duplicates an entire saved workout atomically', async ({ page }) => {
  test.setTimeout(180_000);
  const email = 'trainer-day-copy-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignProgram = randomUUID();
  const title = 'Workout copy program ' + randomUUID();
  const main = page.getByRole('main');

  await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: origin }]);
  await page.goto(programs + '/new');
  await expect(main.getByRole('heading', { name: 'Sign-in required' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Save draft' })).toHaveCount(0);

  const register = await page.request.post(origin + '/backend/v1/auth/register', {
    data: { email, password },
    headers: { origin },
  });
  expect(register.status()).toBe(201);
  const { id: trainer } = (await register.json()) as { id: string };
  await page.context().clearCookies();
  await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: origin }]);

  try {
    await withDisposableDatabase(async (db) => {
      await db.query(
        'INSERT INTO "users" ("id", "email", "password_hash", "role", "updated_at") VALUES ($1, $2, $3, $4, NOW()), ($5, $6, $3, $7, NOW())',
        [
          reviewer,
          reviewer + '@example.test',
          'no-usable-password',
          'ADMIN',
          foreignTrainer,
          foreignTrainer + '@example.test',
          'TRAINER',
        ],
      );
      await db.query(
        'INSERT INTO "trainer_profiles" ("id", "user_id", "is_active", "approved_at", "approved_by_id", "updated_at") VALUES ($1, $2, TRUE, NOW(), $3, NOW())',
        [randomUUID(), trainer, reviewer],
      );
      await db.query(
        'INSERT INTO "training_programs" ("id", "trainer_id", "status", "updated_at") VALUES ($1, $2, $3, NOW())',
        [foreignProgram, foreignTrainer, 'DRAFT'],
      );
      await db.query(
        'INSERT INTO "training_program_versions" ("id", "program_id", "version", "status", "title", "updated_at") VALUES ($1, $2, 1, $3, $4, NOW())',
        [randomUUID(), foreignProgram, 'DRAFT', 'Foreign library fixture'],
      );
    });

    await page.goto(origin + '/login');
    await main.getByLabel('Email address').fill(email);
    await main.getByLabel('Password').fill(password);
    await main.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(origin + '/workspace');

    await page.goto(programs + '/' + foreignProgram + '/versions');
    await expect(main.getByRole('heading', { name: 'Program not found' })).toBeVisible();
    const backend = origin + '/backend/v1/training-programs';
    const created = await page.request.post(backend, {
      headers: { origin },
      data: { title, durationWeeks: 2 },
    });
    expect(created.status()).toBe(201);
    const program = (await created.json()) as { id: string; versions: Array<{ id: string }> };
    const versionId = program.versions[0]!.id;
    const detail = programs + '/' + program.id;
    const versionPath = backend + '/' + program.id + '/versions/' + versionId;
    await page.goto(detail + '/preview');
    await expect(main.getByText('Add at least one training day.', { exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Publish version' })).toHaveCount(0);
    await page.goto(detail + '/versions/' + versionId);
    await expect(main.getByRole('heading', { name: 'Program not found' })).toBeVisible();

    const catalog = await page.request.get(origin + '/backend/v1/exercises?search=bench&limit=20');
    expect(catalog.status()).toBe(200);
    const { data } = (await catalog.json()) as { data: Array<{ id: string; slug: string | null }> };
    const exercise = data.find((item) => item.slug === 'barbell-bench-press');
    expect(exercise).toBeDefined();
    const day = await page.request.post(versionPath + '/workouts', {
      headers: { origin },
      data: { weekNumber: 1, dayNumber: 1, title: 'Upper body', notes: 'Original day notes' },
    });
    expect(day.status()).toBe(201);
    const dayId = (await day.json()).workouts[0].id as string;
    const exercisePath = versionPath + '/workouts/' + dayId + '/exercises';
    const added = await page.request.post(exercisePath, {
      headers: { origin },
      data: { exerciseId: exercise!.id, notes: 'Original exercise notes' },
    });
    expect(added.status()).toBe(201);
    const exerciseId = (await added.json()).workouts[0].exercises[0].id as string;
    const addedSet = await page.request.post(exercisePath + '/' + exerciseId + '/sets', {
      headers: { origin },
      data: {
        plannedReps: 8,
        plannedWeightKg: 62.5,
        restSeconds: 0,
        targetRir: 0,
        targetRpe: 8.5,
        notes: 'Original prescription',
      },
    });
    expect(addedSet.status()).toBe(201);

    const duplicatePath = versionPath + '/workouts/' + dayId + '/duplicate';
    await page.goto(detail + '/edit');
    const schedule = main.getByRole('region', { name: 'Training days' });
    await main.getByLabel('Destination for copy').selectOption('3');
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url() === duplicatePath)
        writes.push(request.url());
    });
    let confirm = page.waitForEvent('dialog');
    let click = main.getByRole('button', { name: 'Duplicate day', exact: true }).click();
    await (await confirm).dismiss();
    await click;
    expect(writes).toHaveLength(0);
    confirm = page.waitForEvent('dialog');
    click = main.getByRole('button', { name: 'Duplicate day', exact: true }).click();
    const response = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url() === duplicatePath,
    );
    await (await confirm).accept();
    await click;
    const copied = await response;
    expect(copied.status()).toBe(201);
    await expect(
      schedule.getByRole('button', { name: /Upper body.*Week 1.*Day 3/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(main.getByLabel('Notes (optional)')).toHaveValue('Original day notes');
    await expect(main.getByText('Original exercise notes', { exact: true })).toBeVisible();
    await expect(main.getByText('Original prescription', { exact: true })).toBeVisible();
    expect(writes).toHaveLength(1);
    const { workouts } = (await copied.json()) as {
      workouts: Array<{
        id: string;
        weekNumber: number;
        dayNumber: number;
        exercises: Array<{
          id: string;
          exerciseId: string;
          sets: Array<{
            id: string;
            plannedWeightKg: string;
            targetRir: number;
            restSeconds: number;
            targetRpe: string;
          }>;
        }>;
      }>;
    };
    const original = workouts.find((row) => row.id === dayId)!;
    const clone = workouts.find((row) => row.dayNumber === 3)!;
    expect(clone.id).not.toBe(original.id);
    expect(clone.exercises[0]!.id).not.toBe(original.exercises[0]!.id);
    expect(clone.exercises[0]!.exerciseId).toBe(original.exercises[0]!.exerciseId);
    expect(clone.exercises[0]!.sets[0]!.id).not.toBe(original.exercises[0]!.sets[0]!.id);
    expect(clone.exercises[0]!.sets[0]).toMatchObject({
      plannedWeightKg: '62.5',
      targetRir: 0,
      restSeconds: 0,
      targetRpe: '8.5',
    });
    await page.reload();
    await schedule.getByRole('button', { name: /Upper body.*Week 1.*Day 3/ }).click();
    await expect(main.getByText('Original prescription', { exact: true })).toBeVisible();
    // Same destination conflicts, and simultaneous requests for a new slot create exactly one tree.
    const occupied = await page.request.post(duplicatePath, {
      headers: { origin },
      data: { weekNumber: 1, dayNumber: 3 },
    });
    expect(occupied.status()).toBe(409);
    const invalid = await page.request.post(duplicatePath, {
      headers: { origin },
      data: { weekNumber: 3, dayNumber: 1 },
    });
    expect(invalid.status()).toBe(400);
    const foreign = await page.request.post(
      versionPath + '/workouts/' + randomUUID() + '/duplicate',
      { headers: { origin }, data: { weekNumber: 2, dayNumber: 2 } },
    );
    expect(foreign.status()).toBe(404);
    const concurrent = await Promise.all(
      [1, 2].map(() =>
        page.request.post(duplicatePath, {
          headers: { origin },
          data: { weekNumber: 2, dayNumber: 2 },
        }),
      ),
    );
    expect(concurrent.map((r) => r.status()).sort()).toEqual([201, 409]);
    const verified = await page.request.get(versionPath);
    expect(verified.status()).toBe(200);
    expect((await verified.json()).workouts).toHaveLength(3);
    const published = await page.request.post(versionPath + '/publish', { headers: { origin } });
    expect(published.status()).toBe(200);
    const immutable = await page.request.post(duplicatePath, {
      headers: { origin },
      data: { weekNumber: 2, dayNumber: 3 },
    });
    expect(immutable.status()).toBe(409);
  } finally {
    await withDisposableDatabase(async (db) => {
      await db.query(
        'DELETE FROM "training_program_versions" WHERE "program_id" IN (SELECT "id" FROM "training_programs" WHERE "trainer_id" IN ($1, $2))',
        [trainer, foreignTrainer],
      );
      await db.query('DELETE FROM "training_programs" WHERE "trainer_id" IN ($1, $2)', [
        trainer,
        foreignTrainer,
      ]);
      await db.query('DELETE FROM "trainer_profiles" WHERE "user_id" = $1', [trainer]);
      await db.query('DELETE FROM "users" WHERE "id" IN ($1, $2, $3)', [
        trainer,
        foreignTrainer,
        reviewer,
      ]);
    });
  }
});
