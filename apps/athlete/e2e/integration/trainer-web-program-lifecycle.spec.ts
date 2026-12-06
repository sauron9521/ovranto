import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const programs = origin + '/workspace/programs';
const password = 'BrowserTest123!';

test('Trainer Web publishes and clones immutable program versions', async ({ page }) => {
  test.setTimeout(180_000);
  const email = 'trainer-publishing-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignProgram = randomUUID();
  const title = 'Lifecycle program ' + randomUUID();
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

    const writes: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (
        request.method() === 'POST' &&
        (/\/publish-reviewed$/.test(path) || /\/versions\/drafts$/.test(path))
      )
        writes.push(path);
    });
    await page.goto(detail + '/preview');
    const validation = main.getByRole('region', { name: 'Pre-publication validation' });
    await expect(validation.getByText('No structural issues found.')).toBeVisible();
    await expect(main.getByText('Exercise type: Strength', { exact: true })).toBeVisible();
    await expect(main.locator('time[datetime]')).toHaveCount(2);
    const snapshotDate = await main.locator('time[datetime]').first().getAttribute('datetime');
    expect(snapshotDate).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    await validation.getByRole('button', { name: 'Publish version' }).click();
    await validation.getByRole('button', { name: 'Cancel' }).click();
    expect(writes).toEqual([]);
    // Change a nested value after the trainer reviewed the preview.
    await validation.getByRole('button', { name: 'Publish version' }).click();
    const changed = await page.request.patch(
      exercisePath +
        '/' +
        exerciseId +
        '/sets/' +
        (await addedSet.json()).workouts[0].exercises[0].sets[0].id,
      { headers: { origin }, data: { plannedReps: 9 } },
    );
    expect(changed.status()).toBe(200);
    const stale = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url() === versionPath + '/publish-reviewed',
    );
    await validation.getByRole('button', { name: 'Confirm', exact: true }).click();
    expect((await stale).status()).toBe(409);
    await expect(validation.getByRole('alert')).toContainText('The program state changed');
    const stillDraft = await page.request.get(versionPath);
    expect(await stillDraft.json()).toMatchObject({ status: 'DRAFT', publishedAt: null });
    await validation.getByRole('link', { name: 'Review program' }).click();
    await expect(page).toHaveURL(detail + '/preview');
    await expect(main.getByText('9', { exact: true })).toBeVisible();
    writes.length = 0;
    await validation.getByRole('button', { name: 'Publish version' }).click();
    const publishResponse = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url() === versionPath + '/publish-reviewed',
    );
    await validation.getByRole('button', { name: 'Confirm', exact: true }).evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    expect((await publishResponse).status()).toBe(200);
    await expect(validation.getByRole('status')).toHaveText('Version published.');
    expect(writes).toEqual([new URL(versionPath + '/publish-reviewed').pathname]);
    await validation.getByRole('link', { name: 'Review program' }).click();
    await expect(page).toHaveURL(detail);
    await expect(main.getByRole('link', { name: 'Edit schedule' })).toHaveCount(0);
    await expect(main.getByRole('link', { name: 'View latest published version' })).toHaveAttribute(
      'href',
      new URL(detail + '/versions/' + versionId).pathname,
    );
    await main.getByRole('link', { name: 'Version history' }).click();
    await expect(page).toHaveURL(detail + '/versions');
    await main.getByRole('link', { name: 'View version 1' }).click();
    await expect(page).toHaveURL(detail + '/versions/' + versionId);
    await expect(main.getByText('Original prescription')).toBeVisible();
    await expect(main.getByText('Exercise type: Strength', { exact: true })).toBeVisible();
    await expect(main.locator('time[datetime]')).toHaveCount(2);
    await expect(main.getByRole('link', { name: 'Edit schedule' })).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Publish version' })).toHaveCount(0);
    const immutable = await page.request.patch(versionPath, {
      headers: { origin },
      data: { title: 'Forbidden edit' },
    });
    expect(immutable.status()).toBe(409);
    await main.getByRole('link', { name: 'Back to program' }).click();
    await main.getByRole('button', { name: 'Create next draft' }).click();
    const cloneResponse = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        r.url() === backend + '/' + program.id + '/versions/drafts',
    );
    await main.getByRole('button', { name: 'Confirm', exact: true }).evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    const clone = await cloneResponse;
    expect(clone.status()).toBe(201);
    const cloned = (await clone.json()) as { id: string; version: number; status: string };
    expect(cloned).toMatchObject({ version: 2, status: 'DRAFT' });
    expect(cloned.id).not.toBe(versionId);
    await expect(main.getByRole('status').filter({ hasText: 'Next draft created.' })).toBeVisible();
    expect(writes).toHaveLength(2);
    await main.getByRole('link', { name: 'Review program' }).click();
    await expect(page).toHaveURL(detail);
    await main.getByRole('link', { name: 'Program preview' }).click();
    await expect(main.getByText('Original prescription')).toBeVisible();
    await expect(main.getByRole('button', { name: 'Publish version' })).toBeVisible();
    const renamed = await page.request.patch(
      backend + '/' + program.id + '/versions/' + cloned.id,
      { headers: { origin }, data: { title: 'Changed draft only' } },
    );
    expect(renamed.status()).toBe(200);
    await page.goto(detail + '/versions/' + versionId);
    await expect(main.getByRole('heading', { name: title })).toBeVisible();
    await expect(main.getByText('Original prescription')).toBeVisible();
    await page.goto(detail + '/versions');
    await expect(main.getByText(/Current draft:.*2/)).toBeVisible();
    await expect(main.getByRole('link', { name: 'View version 1' })).toBeVisible();
    await expect(main.getByRole('link', { name: 'View version 2' })).toHaveCount(0);
    const archive = await page.request.delete(backend + '/' + program.id, { headers: { origin } });
    expect(archive.status()).toBe(200);
    await page.goto(detail);
    await expect(main.getByRole('heading', { name: 'Changed draft only' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Create next draft' })).toHaveCount(0);
    await expect(main.getByRole('link', { name: 'Program preview' })).toHaveCount(0);
    await main.getByRole('link', { name: 'Archived draft', exact: true }).click();
    await expect(page).toHaveURL(detail + '/preview');
    await expect(
      main.getByText('This program is archived. Its draft is available for read-only review.'),
    ).toBeVisible();
    await expect(main.getByText('Original prescription')).toBeVisible();
    await expect(main.getByRole('link', { name: 'Edit schedule' })).toHaveCount(0);
    await expect(main.getByRole('link', { name: 'Program settings' })).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Publish version' })).toHaveCount(0);
    await page.goto(detail + '/versions');
    await main.getByRole('link', { name: 'View archived draft' }).click();
    await expect(main.getByText('Original prescription')).toBeVisible();
    await page.goto(detail + '/edit');
    await expect(main.getByRole('button', { name: 'Apply day changes' })).toHaveCount(0);
    await page.goto(detail + '/settings');
    await expect(main.getByRole('button', { name: 'Save settings' })).toHaveCount(0);
    await page.goto(detail + '/versions/' + versionId);
    await expect(main.getByRole('heading', { name: title })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.context().addCookies([
      { name: 'gym-locale', value: 'uk', url: origin },
      { name: 'ovranto-theme', value: 'dark', url: origin },
    ]);
    await page.goto(detail + '/preview');
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(main.getByText('Тип вправи: Силова', { exact: true })).toBeVisible();
    await expect(main.locator('time[datetime]')).toHaveCount(2);
    await expect(
      main.getByText('Програму архівовано. Чернетка доступна лише для перегляду.'),
    ).toBeVisible();
    await expect(main.getByText('Original prescription')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await test.info().attach('archived-draft-mobile-uk-dark', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.context().addCookies([
      { name: 'gym-locale', value: 'en', url: origin },
      { name: 'ovranto-theme', value: 'light', url: origin },
    ]);
    await page.goto(detail + '/preview');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('html')).toHaveClass(/light/);
    await expect(main.getByText('Original prescription')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await test.info().attach('archived-draft-desktop-en-light', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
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
