import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type { operations } from '@ovranto/api-client';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const programs = origin + '/workspace/programs';
const password = 'BrowserTest123!';

test('Trainer draft batch saves existing rows atomically with revision checks', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const email = 'trainer-batch-save-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignProgram = randomUUID();
  const foreignVersion = randomUUID();
  const title = 'Batch save program ' + randomUUID();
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
        [foreignVersion, foreignProgram, 'DRAFT', 'Foreign library fixture'],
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

    type Save = operations['TrainingProgramVersionsController_saveDraftContent_v1'];
    type Body = Save['requestBody']['content']['application/json'];
    type Snapshot = Save['responses'][200]['content']['application/json'];
    const contentPath = versionPath + '/draft-content';
    const foreignPath =
      backend + '/' + foreignProgram + '/versions/' + foreignVersion + '/draft-content';
    const read = async (): Promise<Snapshot> => {
      const response = await page.request.get(contentPath);
      expect(response.status()).toBe(200);
      return response.json();
    };
    const save = (body: Body) =>
      page.request.patch(contentPath, { headers: { origin }, data: body });
    const original = await read();
    const setId = original.version.workouts[0]!.exercises[0]!.sets[0]!.id;
    const changes: Body['changes'] = [
      {
        kind: 'metadata',
        values: { title: 'Unified title', description: 'Batch description', durationWeeks: 3 },
      },
      { kind: 'workout', workoutId: dayId, values: { title: 'Unified day', notes: null } },
      { kind: 'exercise', workoutId: dayId, exerciseId, values: { notes: 'Batch exercise notes' } },
      {
        kind: 'set',
        workoutId: dayId,
        exerciseId,
        setId,
        values: {
          plannedReps: 10,
          plannedWeightKg: 65.5,
          targetRir: 0,
          restSeconds: 0,
          notes: 'Batch prescription',
        },
      },
    ];
    expect(original.revision).toMatch(/^[a-f0-9]{64}$/);
    expect((await page.request.get(foreignPath)).status()).toBe(404);
    expect(
      (
        await page.request.patch(foreignPath, {
          headers: { origin },
          data: { expectedRevision: original.revision, changes },
        })
      ).status(),
    ).toBe(404);
    const invalid = await save({
      expectedRevision: original.revision,
      changes: [
        changes[0]!,
        {
          kind: 'set',
          workoutId: dayId,
          exerciseId,
          setId: randomUUID(),
          values: { plannedReps: 5 },
        },
      ],
    });
    expect(invalid.status()).toBe(409);
    expect(await read()).toEqual(original);
    const response = await save({ expectedRevision: original.revision, changes });
    expect(response.status()).toBe(200);
    const updated = (await response.json()) as Snapshot;
    expect(updated.revision).not.toBe(original.revision);
    expect(updated.version).toMatchObject({
      id: versionId,
      title: 'Unified title',
      description: 'Batch description',
      durationWeeks: 3,
      workouts: [
        {
          id: dayId,
          title: 'Unified day',
          notes: null,
          exercises: [
            {
              id: exerciseId,
              notes: 'Batch exercise notes',
              sets: [
                {
                  id: setId,
                  plannedReps: 10,
                  plannedWeightKg: '65.5',
                  targetRir: 0,
                  restSeconds: 0,
                  notes: 'Batch prescription',
                },
              ],
            },
          ],
        },
      ],
    });
    expect(await read()).toEqual(updated);
    // Existing single-row writes must invalidate the earlier full-tree token.
    const legacy = await page.request.patch(exercisePath + '/' + exerciseId + '/sets/' + setId, {
      headers: { origin },
      data: { plannedReps: 11 },
    });
    expect(legacy.status()).toBe(200);
    expect(
      (
        await save({
          expectedRevision: updated.revision,
          changes: [{ kind: 'metadata', values: { title: 'Stale title' } }],
        })
      ).status(),
    ).toBe(409);
    const fresh = await read();
    expect(fresh.version.workouts[0]!.exercises[0]!.sets[0]!.plannedReps).toBe(11);
    expect(fresh.version.title).toBe('Unified title');
    const concurrent = await Promise.all(
      ['Writer A', 'Writer B'].map((title) =>
        save({
          expectedRevision: fresh.revision,
          changes: [{ kind: 'metadata', values: { title } }],
        }),
      ),
    );
    expect(concurrent.map((r) => r.status()).sort()).toEqual([200, 409]);
    const winner = (await concurrent.find((r) => r.status() === 200)!.json()) as Snapshot;
    expect(await read()).toEqual(winner);
    await page.goto(detail + '/edit');
    await main.getByLabel('Day name').fill('Unsaved local day');
    await main.getByRole('button', { name: 'Apply day changes' }).click();
    await expect(main.getByText('Local commands: 1/50')).toBeVisible();
    expect(await read()).toEqual(winner);
    const external = await page.request.patch(versionPath + '/workouts/' + dayId, {
      headers: { origin },
      data: { title: 'Other session day' },
    });
    expect(external.status()).toBe(200);
    const conflict = page.waitForResponse(
      (res) => res.request().method() === 'PATCH' && res.url().endsWith('/draft-content'),
    );
    const saveDraft = main.getByRole('button', { name: 'Save draft', exact: true });
    await saveDraft.click();
    expect((await conflict).status()).toBe(409);
    await expect(saveDraft).toBeDisabled();
    await expect(main.getByLabel('Day name')).toHaveValue('Unsaved local day');
    await expect(main.getByText('Local commands: 1/50')).toBeVisible();
    const reload = main.getByRole('button', { name: 'Review schedule' });
    const cancelReload = page.waitForEvent('dialog');
    const cancelClick = reload.click();
    await (await cancelReload).dismiss();
    await cancelClick;
    await expect(main.getByLabel('Day name')).toHaveValue('Unsaved local day');
    const confirmReload = page.waitForEvent('dialog');
    const reloadClick = reload.click();
    await (await confirmReload).accept();
    await reloadClick;
    await expect(main.getByLabel('Day name')).toHaveValue('Other session day');
    await expect(main.getByText('Local commands: 0/50')).toBeVisible();
    // Browser recovery is opt-in and scoped to this owned draft.
    const keep = main.getByRole('checkbox', {
      name: 'Keep a recovery copy of applied edits in this browser',
    });
    await keep.check();
    await main.getByLabel('Day name').fill('Recovered local day');
    await main.getByRole('button', { name: 'Apply day changes' }).click();
    await expect(main.getByText('Local commands: 1/50')).toBeVisible();
    const backupCount = () =>
      page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) =>
            key.startsWith('ovranto:trainer:draft-recovery:v1:'),
          ).length,
      );
    expect(await backupCount()).toBe(1);
    // Simulate a tab reopening (a new page shares origin storage, not React state).
    const reopened = await page.context().newPage();
    await reopened.goto(detail + '/edit');
    const reopenedMain = reopened.getByRole('main');
    await expect(reopenedMain.getByRole('heading', { name: 'Draft recovery' })).toBeVisible();
    await expect(
      reopenedMain.getByText('Saved server fields are unchanged.', { exact: false }),
    ).toBeVisible();
    await reopenedMain.getByRole('button', { name: 'Restore local draft' }).click();
    await expect(reopenedMain.getByLabel('Day name')).toHaveValue('Recovered local day');
    await expect(reopenedMain.getByText('Local commands: 1/50')).toBeVisible();
    // A different server-side field changed. Review proposes a safe merge only.
    expect(
      (
        await page.request.patch(versionPath + '/workouts/' + dayId, {
          headers: { origin },
          data: { notes: 'Server newer note' },
        })
      ).status(),
    ).toBe(200);
    const rebaseConflict = reopened.waitForResponse(
      (res) => res.request().method() === 'PATCH' && res.url().endsWith('/draft-content'),
    );
    await reopenedMain.getByRole('button', { name: 'Save draft', exact: true }).click();
    expect((await rebaseConflict).status()).toBe(409);
    const reviewDialog = reopened.waitForEvent('dialog');
    const reviewClick = reopenedMain.getByRole('button', { name: 'Review schedule' }).click();
    await (await reviewDialog).accept();
    await reviewClick;
    await expect(reopenedMain.getByRole('heading', { name: 'Draft recovery' })).toBeVisible();
    await expect(
      reopenedMain.getByRole('heading', { name: 'Proposed merged draft' }),
    ).toBeVisible();
    await reopenedMain.getByRole('button', { name: 'Restore merged edits' }).click();
    await expect(reopenedMain.getByLabel('Day name')).toHaveValue('Recovered local day');
    await expect(reopenedMain.getByLabel('Notes (optional)')).toHaveValue('Server newer note');
    expect((await read()).version.workouts[0]!.title).toBe('Other session day');
    await reopenedMain.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(reopenedMain.getByText('Local commands: 0/50')).toBeVisible();
    expect(await backupCount()).toBe(0);
    expect((await read()).version.workouts[0]).toMatchObject({
      title: 'Recovered local day',
      notes: 'Server newer note',
    });
    await reopened.close();
    await page.reload();
    await expect(main.getByLabel('Day name')).toHaveValue('Recovered local day');
    // Overlapping server edits must not be silently replayed.
    await keep.check();
    await main.getByLabel('Day name').fill('Local overlapping title');
    await main.getByRole('button', { name: 'Apply day changes' }).click();
    expect(
      (
        await page.request.patch(versionPath + '/workouts/' + dayId, {
          headers: { origin },
          data: { title: 'Server overlapping title' },
        })
      ).status(),
    ).toBe(200);
    const overlap = await page.context().newPage();
    await overlap.goto(detail + '/edit');
    const overlapMain = overlap.getByRole('main');
    await expect(overlapMain.getByRole('heading', { name: 'Draft recovery' })).toBeVisible();
    await expect(
      overlapMain.getByText('Automatic merge is blocked.', { exact: false }),
    ).toBeVisible();
    await expect(overlapMain.getByRole('button', { name: 'Restore merged edits' })).toHaveCount(0);
    await expect(overlapMain.getByRole('button', { name: 'Restore local draft' })).toHaveCount(0);
    const discardDialog = overlap.waitForEvent('dialog');
    const discardClick = overlapMain
      .getByRole('button', { name: 'Discard copy and open server draft' })
      .click();
    await (await discardDialog).accept();
    await discardClick;
    await expect(overlapMain.getByLabel('Day name')).toHaveValue('Server overlapping title');
    expect(await backupCount()).toBe(0);
    await overlap.close();
    // Original page has unapplied local state; navigate only after explicit confirmation.
    page.once('dialog', (dialog) => dialog.accept());
    await page.goto(detail + '/preview');
    await expect(main.getByRole('heading', { name: winner.version.title })).toBeVisible();
    await expect(main.getByText('Batch prescription', { exact: true })).toBeVisible();
    const published = await page.request.post(versionPath + '/publish', { headers: { origin } });
    expect(published.status()).toBe(200);
    expect((await save({ expectedRevision: winner.revision, changes })).status()).toBe(409);
    expect((await page.request.get(contentPath)).status()).toBe(409);
    const archived = await page.request.delete(backend + '/' + program.id, { headers: { origin } });
    expect(archived.status()).toBe(200);
    expect((await page.request.get(contentPath)).status()).toBe(409);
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
