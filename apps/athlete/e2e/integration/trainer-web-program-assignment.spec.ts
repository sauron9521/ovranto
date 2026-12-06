import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const programs = origin + '/workspace/programs';
const password = 'BrowserTest123!';

test('Trainer Web assigns a fixed published version from the library', async ({ page }) => {
  test.setTimeout(180_000);
  const email = 'trainer-assignment-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignProgram = randomUUID();
  const athlete = randomUUID();
  const pendingAthlete = randomUUID();
  const relation = randomUUID();
  const pendingRelation = randomUUID();
  const foreignRelation = randomUUID();
  const athleteEmail = athlete + '@example.test';
  const title = 'Assignment program ' + randomUUID();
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
        'INSERT INTO "users" ("id", "email", "password_hash", "role", "updated_at") VALUES ($1,$2,$3,$4,NOW()),($5,$6,$3,$4,NOW())',
        [
          athlete,
          athleteEmail,
          'no-usable-password',
          'ATHLETE',
          pendingAthlete,
          pendingAthlete + '@example.test',
        ],
      );
      await db.query(
        'INSERT INTO "trainer_athletes" ("id","trainer_id","athlete_id","initiated_by_id","status","updated_at") VALUES ($1,$2,$3,$2,$4,NOW()),($5,$2,$6,$2,$7,NOW()),($8,$9,$2,$9,$4,NOW())',
        [
          relation,
          trainer,
          athlete,
          'ACTIVE',
          pendingRelation,
          pendingAthlete,
          'PENDING',
          foreignRelation,
          foreignTrainer,
        ],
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
    const assignPath = detail + '/versions/' + versionId + '/assign';
    await page.goto(assignPath);
    await expect(
      main.getByRole('heading', { name: 'This program cannot be assigned.' }),
    ).toBeVisible();
    await expect(main.getByText(athleteEmail)).toHaveCount(0);

    const catalog = await page.request.get(origin + '/backend/v1/exercises?search=bench&limit=20');
    expect(catalog.status()).toBe(200);
    const { data } = (await catalog.json()) as { data: Array<{ id: string; slug: string | null }> };
    const exercise = data.find((item) => item.slug === 'barbell-bench-press');
    expect(exercise).toBeDefined();
    const day = await page.request.post(versionPath + '/workouts', {
      headers: { origin },
      data: { weekNumber: 1, dayNumber: 1, title: 'Upper body' },
    });
    expect(day.status()).toBe(201);
    const dayId = (await day.json()).workouts[0].id as string;
    const exercisePath = versionPath + '/workouts/' + dayId + '/exercises';
    const added = await page.request.post(exercisePath, {
      headers: { origin },
      data: { exerciseId: exercise!.id },
    });
    expect(added.status()).toBe(201);
    const exerciseId = (await added.json()).workouts[0].exercises[0].id as string;
    const addedSet = await page.request.post(exercisePath + '/' + exerciseId + '/sets', {
      headers: { origin },
      data: { plannedReps: 8, plannedWeightKg: 62.5, notes: 'Original prescription' },
    });
    expect(addedSet.status()).toBe(201);

    const published = await page.request.post(versionPath + '/publish', { headers: { origin } });
    expect(published.status()).toBe(200);
    await page.goto(detail);
    await main.getByRole('link', { name: 'Assign program', exact: true }).click();
    await expect(page).toHaveURL(assignPath);
    const list = main.getByRole('list', { name: 'Active clients' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list.getByText(athleteEmail)).toBeVisible();
    await expect(main.getByText(pendingAthlete + '@example.test')).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Assign version to client' })).toHaveCount(0);
    const clone = await page.request.post(backend + '/' + program.id + '/versions/drafts', {
      headers: { origin },
    });
    expect(clone.status()).toBe(201);
    const cloned = (await clone.json()) as { id: string; version: number };
    expect(cloned.version).toBe(2);
    await page.goto(detail + '/versions/' + cloned.id + '/assign');
    await expect(main.getByRole('button', { name: 'Assign version to client' })).toHaveCount(0);
    await expect(main.getByText(athleteEmail)).toHaveCount(0);
    await page.goto(assignPath + '?relationId=' + foreignRelation);
    await expect(main.getByText(/client is unavailable on this page/)).toBeVisible();
    await expect(main.getByRole('button', { name: 'Assign version to client' })).toHaveCount(0);
    await page.goto(assignPath + '?relationId=' + pendingRelation);
    await expect(main.getByText(/client is unavailable on this page/)).toBeVisible();
    await page.goto(detail + '/versions');
    await main.getByRole('link', { name: 'View version 1' }).click();
    await main.getByRole('link', { name: 'Assign program', exact: true }).click();
    await list.getByRole('link', { name: 'Select client' }).click();
    const confirmation = main.getByRole('region', { name: 'Confirm assignment' });
    await expect(confirmation.getByText('Selected client: ' + athleteEmail)).toBeVisible();
    await expect(confirmation.getByText(/Selected version:.*Version 1/)).toBeVisible();
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/assignments'))
        writes.push(request.url());
    });
    const submit = confirmation.getByRole('button', { name: 'Assign version to client' });
    await submit.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(confirmation.getByRole('status')).toContainText('Program assigned.');
    expect(writes).toEqual([versionPath + '/assignments']);
    await confirmation.getByRole('link', { name: 'Review client assignments' }).click();
    await expect(page).toHaveURL(origin + '/workspace/clients/' + relation);
    await expect(
      main.getByRole('list', { name: 'Assigned programs' }).getByText(title),
    ).toBeVisible();
    await withDisposableDatabase(async (db) => {
      const result = await db.query(
        'SELECT "version_id","status" FROM "training_program_assignments" WHERE "trainer_athlete_id"=$1',
        [relation],
      );
      expect(result.rows).toEqual([{ version_id: versionId, status: 'ACTIVE' }]);
    });
    await page.goto(assignPath + '?relationId=' + relation);
    await confirmation.getByRole('button', { name: 'Assign version to client' }).click();
    await expect(confirmation.getByRole('status')).toContainText('Conflict:');
    // A previously rendered confirmation must not bypass current relationship state.
    await page.goto(assignPath + '?relationId=' + relation);
    await expect(
      confirmation.getByRole('button', { name: 'Assign version to client' }),
    ).toBeEnabled();
    await withDisposableDatabase(async (db) => {
      await db.query('UPDATE "trainer_athletes" SET "status"=$1,"updated_at"=NOW() WHERE "id"=$2', [
        'TERMINATED',
        relation,
      ]);
    });
    await confirmation.getByRole('button', { name: 'Assign version to client' }).click();
    await expect(confirmation.getByRole('status')).toContainText('Conflict:');
    await page.goto(assignPath + '?relationId=' + relation);
    await expect(main.getByRole('button', { name: 'Assign version to client' })).toHaveCount(0);
    const archive = await page.request.delete(backend + '/' + program.id, { headers: { origin } });
    expect(archive.status()).toBe(200);
    await page.goto(assignPath);
    await expect(
      main.getByRole('heading', { name: 'This program cannot be assigned.' }),
    ).toBeVisible();
    await page.goto(detail + '/versions/' + versionId);
    await expect(main.getByRole('link', { name: 'Assign program', exact: true })).toHaveCount(0);
  } finally {
    await withDisposableDatabase(async (db) => {
      await db.query('DELETE FROM "training_program_assignments" WHERE "trainer_athlete_id"=$1', [
        relation,
      ]);
      await db.query('DELETE FROM "trainer_athletes" WHERE "id" IN ($1,$2,$3)', [
        relation,
        pendingRelation,
        foreignRelation,
      ]);
      await db.query(
        'DELETE FROM "training_program_versions" WHERE "program_id" IN (SELECT "id" FROM "training_programs" WHERE "trainer_id" IN ($1, $2))',
        [trainer, foreignTrainer],
      );
      await db.query('DELETE FROM "training_programs" WHERE "trainer_id" IN ($1, $2)', [
        trainer,
        foreignTrainer,
      ]);
      await db.query('DELETE FROM "trainer_profiles" WHERE "user_id" = $1', [trainer]);
      await db.query('DELETE FROM "users" WHERE "id" IN ($1, $2, $3, $4, $5)', [
        trainer,
        foreignTrainer,
        reviewer,
        athlete,
        pendingAthlete,
      ]);
    });
  }
});
