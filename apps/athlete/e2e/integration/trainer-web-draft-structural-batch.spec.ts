import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type { operations } from '@ovranto/api-client';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const programs = origin + '/workspace/programs';
const password = 'BrowserTest123!';

test('Trainer draft structural batch creates, moves, reorders and removes a dependent tree atomically', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const email = 'trainer-structural-batch-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignProgram = randomUUID();
  const foreignVersion = randomUUID();
  const title = 'Structural batch program ' + randomUUID();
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
    const newDay = randomUUID(),
      newExercise = randomUUID(),
      newSet = randomUUID(),
      newSet2 = randomUUID(),
      extraExercise = randomUUID();
    const foreignDay = randomUUID();
    await withDisposableDatabase((db) =>
      db.query(
        'INSERT INTO "training_program_workouts" ("id","version_id","week_number","day_number","title","updated_at") VALUES ($1,$2,1,1,$3,NOW())',
        [foreignDay, foreignVersion, 'Foreign day'],
      ),
    );
    const invalidCatalog = await save({
      expectedRevision: original.revision,
      changes: [
        {
          kind: 'create-exercise',
          workoutId: dayId,
          exerciseId: newExercise,
          values: { exerciseId: randomUUID() },
        },
      ],
    });
    expect(invalidCatalog.status()).toBe(404);
    const invalidOrder = await save({
      expectedRevision: original.revision,
      changes: [
        { kind: 'metadata', values: { title: 'Never commit' } },
        { kind: 'reorder-sets', workoutId: dayId, exerciseId, values: { setIds: [] } },
      ],
    });
    expect(invalidOrder.status()).toBe(400);
    const collision = await save({
      expectedRevision: original.revision,
      changes: [
        { kind: 'metadata', values: { title: 'Must roll back' } },
        {
          kind: 'create-workout',
          workoutId: foreignDay,
          values: { title: 'Collision', weekNumber: 1, dayNumber: 2 },
        },
      ],
    });
    expect(collision.status()).toBe(409);
    expect(await read()).toEqual(original);
    const occupied = await save({
      expectedRevision: original.revision,
      changes: [
        {
          kind: 'create-workout',
          workoutId: newDay,
          values: { title: 'Occupied', weekNumber: 1, dayNumber: 1 },
        },
      ],
    });
    expect(occupied.status()).toBe(409);
    expect(await read()).toEqual(original);
    const changes: Body['changes'] = [
      { kind: 'metadata', values: { title: 'Structural batch', durationWeeks: 3 } },
      {
        kind: 'create-workout',
        workoutId: newDay,
        values: { title: 'New training day', weekNumber: 3, dayNumber: 2 },
      },
      {
        kind: 'create-exercise',
        workoutId: newDay,
        exerciseId: newExercise,
        values: { exerciseId: exercise!.id, notes: 'Server catalog snapshot' },
      },
      {
        kind: 'create-set',
        workoutId: newDay,
        exerciseId: newExercise,
        setId: newSet,
        values: { plannedReps: 10, plannedWeightKg: 65.5, restSeconds: 0, targetRir: 0 },
      },
      {
        kind: 'create-set',
        workoutId: newDay,
        exerciseId: newExercise,
        setId: newSet2,
        values: { plannedReps: 12 },
      },
      {
        kind: 'reorder-sets',
        workoutId: newDay,
        exerciseId: newExercise,
        values: { setIds: [newSet2, newSet] },
      },
      {
        kind: 'create-exercise',
        workoutId: newDay,
        exerciseId: extraExercise,
        values: { exerciseId: exercise!.id },
      },
      {
        kind: 'reorder-exercises',
        workoutId: newDay,
        values: { exerciseIds: [extraExercise, newExercise] },
      },
      { kind: 'move-workout', workoutId: dayId, values: { weekNumber: 2, dayNumber: 1 } },
      { kind: 'set', workoutId: dayId, exerciseId, setId, values: { plannedReps: 11 } },
    ];
    expect(
      (
        await page.request.patch(foreignPath, {
          headers: { origin },
          data: { expectedRevision: original.revision, changes },
        })
      ).status(),
    ).toBe(404);
    const response = await save({ expectedRevision: original.revision, changes });
    expect(response.status(), await response.text()).toBe(200);
    const updated = (await response.json()) as Snapshot;
    expect(updated.revision).not.toBe(original.revision);
    expect(updated.version).toMatchObject({
      id: versionId,
      title: 'Structural batch',
      durationWeeks: 3,
      workouts: [
        {
          id: dayId,
          weekNumber: 2,
          dayNumber: 1,
          exercises: [{ id: exerciseId, sets: [{ id: setId, plannedReps: 11 }] }],
        },
        {
          id: newDay,
          weekNumber: 3,
          dayNumber: 2,
          exercises: [
            { id: extraExercise, sortOrder: 0, exerciseId: exercise!.id },
            {
              id: newExercise,
              sortOrder: 1,
              exerciseId: exercise!.id,
              exerciseNameSnapshot:
                original.version.workouts[0]!.exercises[0]!.exerciseNameSnapshot,
              notes: 'Server catalog snapshot',
              sets: [
                { id: newSet2, setNumber: 1, plannedReps: 12 },
                {
                  id: newSet,
                  setNumber: 2,
                  plannedReps: 10,
                  plannedWeightKg: '65.5',
                  restSeconds: 0,
                  targetRir: 0,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(await read()).toEqual(updated);
    expect((await save({ expectedRevision: original.revision, changes })).status()).toBe(409);
    const removed = await save({
      expectedRevision: updated.revision,
      changes: [
        { kind: 'delete-set', workoutId: newDay, exerciseId: newExercise, setId: newSet2 },
        { kind: 'delete-exercise', workoutId: newDay, exerciseId: extraExercise },
        {
          kind: 'reorder-sets',
          workoutId: newDay,
          exerciseId: newExercise,
          values: { setIds: [newSet] },
        },
        { kind: 'reorder-exercises', workoutId: newDay, values: { exerciseIds: [newExercise] } },
        { kind: 'delete-workout', workoutId: dayId },
      ],
    });
    expect(removed.status(), await removed.text()).toBe(200);
    const final = (await removed.json()) as Snapshot;
    expect(final.version.workouts).toHaveLength(1);
    expect(final.version.workouts[0]).toMatchObject({
      id: newDay,
      exercises: [{ id: newExercise, sortOrder: 0, sets: [{ id: newSet, setNumber: 1 }] }],
    });
    expect(final.version.workouts[0]!.exercises).toHaveLength(1);
    expect(final.version.workouts[0]!.exercises[0]!.sets).toHaveLength(1);
    expect(await read()).toEqual(final);
    await page.goto(detail + '/edit');
    const writes: Body[] = [];
    const directWrites: string[] = [];
    page.on('request', (request) => {
      if (
        !['POST', 'PATCH', 'DELETE'].includes(request.method()) ||
        !request.url().includes('/backend/v1/training-programs/')
      )
        return;
      if (request.method() === 'PATCH' && request.url().endsWith('/draft-content'))
        writes.push(request.postDataJSON());
      else directWrites.push(request.method());
    });
    await main.getByRole('button', { name: 'Add day', exact: true }).click();
    await main.getByLabel('Day name').fill('Local nested day');
    await main.getByRole('button', { name: 'Apply day changes' }).click();
    const panel = main.getByRole('region', { name: 'Day exercises' });
    const catalogName = original.version.workouts[0]!.exercises[0]!.exerciseNameSnapshot;
    await panel.getByRole('searchbox').fill(catalogName);
    await panel.getByRole('button', { name: 'Find exercises' }).click();
    await panel.getByRole('button', { name: 'Add ' + catalogName, exact: true }).click();
    const sets = main.getByRole('group', { name: 'Sets — ' + catalogName });
    await sets.getByRole('button', { name: 'Add set' }).click();
    await sets.getByLabel('Reps (1–1000)').fill('9');
    await sets.getByLabel('Set notes').fill('Created with its parent day');
    await sets.getByRole('button', { name: 'Apply set changes' }).click();
    await expect(main.getByText('Local commands: 3/50')).toBeVisible();
    expect(writes).toEqual([]);
    expect(directWrites).toEqual([]);
    expect(await read()).toEqual(final);
    await main.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(main.getByText('Local commands: 0/50')).toBeVisible();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      expectedRevision: final.revision,
      changes: [{ kind: 'create-workout' }, { kind: 'create-exercise' }, { kind: 'create-set' }],
    });
    expect(directWrites).toEqual([]);
    const saved = await read();
    expect(saved.version.workouts.find((row) => row.title === 'Local nested day')).toMatchObject({
      exercises: [
        {
          exerciseId: exercise!.id,
          sets: [{ plannedReps: 9, notes: 'Created with its parent day' }],
        },
      ],
    });
    await page.reload();
    await expect(main.getByRole('button', { name: /Local nested day.*Week/ })).toBeVisible();
    await page.goto(detail + '/preview');
    await expect(main.getByRole('heading', { name: 'Structural batch' })).toBeVisible();
    await expect(main.getByText('Server catalog snapshot')).toBeVisible();
    expect(
      (await page.request.post(versionPath + '/publish', { headers: { origin } })).status(),
    ).toBe(200);
    expect(
      (
        await save({
          expectedRevision: final.revision,
          changes: [{ kind: 'delete-workout', workoutId: newDay }],
        })
      ).status(),
    ).toBe(409);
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
