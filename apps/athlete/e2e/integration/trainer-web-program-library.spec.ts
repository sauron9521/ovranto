import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const programs = origin + '/workspace/programs';
const password = 'BrowserTest123!';

test('Trainer Web manages its own drafts and training days', async ({ page }) => {
  test.setTimeout(180_000);
  const email = 'trainer-library-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignProgram = randomUUID();
  let title = 'Starter program ' + randomUUID();
  const description = 'Three weekly training sessions';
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

    await main.getByRole('link', { name: 'View all my programs' }).click();
    await expect(main.getByRole('heading', { name: 'My programs' })).toBeVisible();
    await expect(main.getByText('No programs yet.')).toBeVisible();
    await expect(main.getByText('Foreign library fixture')).toHaveCount(0);
    await page.goto(programs + '/' + foreignProgram);
    await expect(main.getByRole('heading', { name: 'Program not found' })).toBeVisible();
    await page.goto(programs + '/' + foreignProgram + '/edit');
    await expect(main.getByRole('heading', { name: 'Program not found' })).toBeVisible();

    await page.goto(programs + '/' + foreignProgram + '/settings');
    await expect(main.getByRole('heading', { name: 'Program not found' })).toBeVisible();
    await page.goto(programs + '/' + foreignProgram + '/preview');
    await expect(main.getByRole('heading', { name: 'Program not found' })).toBeVisible();

    await page.goto(programs);
    await main.getByRole('link', { name: 'Create a program draft' }).click();
    const submit = main.getByRole('button', { name: 'Save draft' });
    await submit.click();
    await expect(main.getByText('Enter a name between 2 and 120 characters.')).toBeVisible();
    await main.getByLabel('Program name').fill(title);
    await main.getByLabel('Description (optional)').fill(description);
    await main.getByLabel('Duration in weeks (optional)').fill('6');

    const posts: string[] = [];
    page.on('request', (request) => {
      const pathname = new URL(request.url()).pathname;
      if (request.method() === 'POST' && pathname.endsWith('/training-programs'))
        posts.push(pathname);
    });
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/backend/v1/training-programs',
    );
    await submit.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    const response = await saved;
    expect(response.status()).toBe(201);
    await expect(main.getByRole('status').filter({ hasText: 'Draft saved.' })).toBeVisible();
    expect(posts).toEqual(['/backend/v1/training-programs']);

    await main.getByRole('link', { name: 'Open draft' }).click();
    await expect(main.getByRole('heading', { name: title })).toBeVisible();
    await expect(main.getByText(description)).toBeVisible();
    await expect(main.getByText('Duration in weeks: 6')).toBeVisible();
    await expect(main.locator('time[datetime]')).toHaveCount(2);
    const createdTimestamp = await main.locator('time[datetime]').first().getAttribute('datetime');
    expect(createdTimestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const draftUrl = page.url();
    await main.getByRole('link', { name: 'Program preview' }).click();
    await expect(page).toHaveURL(draftUrl + '/preview');
    const validation = main.getByRole('region', { name: 'Pre-publication validation' });
    await expect(validation.getByText('Add at least one training day.')).toBeVisible();
    await main.getByRole('link', { name: 'Edit schedule' }).click();
    await expect(page).toHaveURL(draftUrl + '/edit');
    const dayName = main.getByLabel('Day name');
    const week = main.getByLabel('Week (1–6)');
    const dayNumber = main.getByLabel('Day (1–7)');
    const notes = main.getByLabel('Notes (optional)');
    const saveDay = main.getByRole('button', { name: /^(Save day|Apply day changes)$/ });
    const saveDraft = main.getByRole('button', { name: 'Save draft', exact: true });
    const schedule = main.getByRole('region', { name: 'Training days' });
    const dayWrites: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.includes('/backend/v1/training-programs/') && /\/workouts(\/[^/]+)?$/.test(path)) {
        dayWrites.push(request.method());
      }
    });

    await dayName.fill('Lower body');
    await week.fill('7');
    await saveDay.click();
    await expect(main.getByText('Enter a whole number from 1 to 6.')).toBeVisible();
    expect(dayWrites).toEqual([]);
    await week.fill('2');
    await notes.fill('Tempo work');

    const leave = page.waitForEvent('dialog');
    const goBack = main.getByRole('link', { name: 'Back to program' }).click();
    const leaveWarning = await leave;
    expect(leaveWarning.message()).toContain('unsaved changes');
    await leaveWarning.dismiss();
    await goBack;
    await expect(dayName).toHaveValue('Lower body');
    await expect(page).toHaveURL(draftUrl + '/edit');

    await saveDay.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(schedule.getByRole('button', { name: /Lower body.*Week 2.*Day 1/ })).toBeVisible();
    expect(dayWrites).toEqual([]);
    await saveDraft.click();
    await expect(main.getByText('Local commands: 0/50')).toBeVisible();
    await page.reload();
    await expect(notes).toHaveValue('Tempo work');
    await main.getByLabel('Quick schedule slot').selectOption('10');
    await expect(dayNumber).toHaveValue('3');
    await notes.fill('');
    await saveDay.click();
    await expect(schedule.getByRole('button', { name: /Lower body.*Week 2.*Day 3/ })).toBeVisible();
    expect(dayWrites).toEqual([]);
    await saveDraft.click();
    await expect(main.getByText('Local commands: 0/50')).toBeVisible();

    const checkCanonicalDay = await withDisposableDatabase((db) =>
      db.query(
        'SELECT w."week_number", w."day_number", w."notes" FROM "training_program_workouts" w JOIN "training_program_versions" v ON v."id" = w."version_id" JOIN "training_programs" p ON p."id" = v."program_id" WHERE p."trainer_id" = $1',
        [trainer],
      ),
    );
    expect(checkCanonicalDay.rows).toEqual([{ week_number: 2, day_number: 3, notes: null }]);

    await main.getByRole('link', { name: 'Back to program' }).click();
    await main.getByRole('link', { name: 'Program settings' }).click();
    await expect(page).toHaveURL(draftUrl + '/settings');
    const settingsSave = main.getByRole('button', { name: 'Save settings' });
    await expect(settingsSave).toBeDisabled();
    const newTitle = title + ' updated';
    await main.getByLabel('Program name').fill(newTitle);
    await main.getByLabel('Description (optional)').fill('');
    const settingsWeeks = main.getByLabel('Duration in weeks (optional)');
    const settingsWrites: string[] = [];
    page.on('request', (request) => {
      if (
        request.method() === 'PATCH' &&
        /\/versions\/[^/]+$/.test(new URL(request.url()).pathname)
      )
        settingsWrites.push(request.method());
    });
    await settingsWeeks.fill('1');
    await settingsSave.click();
    await expect(settingsWeeks).toHaveAttribute('aria-invalid', 'true');
    await expect(
      main.getByRole('alert').filter({ hasText: 'Last scheduled week: 2.' }),
    ).toBeVisible();
    expect(settingsWrites).toEqual([]);
    await settingsWeeks.fill('4');
    await settingsSave.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(main.getByRole('status').filter({ hasText: 'Settings saved.' })).toBeVisible();
    expect(settingsWrites).toEqual(['PATCH']);
    await main.getByRole('link', { name: 'Open draft' }).click();
    await expect(page).toHaveURL(draftUrl);
    title = newTitle;
    await expect(main.getByRole('heading', { name: title })).toBeVisible();
    const detail = main.getByRole('region', { name: title });
    await expect(detail.getByText('No description added.', { exact: true })).toBeVisible();
    await expect(detail.getByText('Duration in weeks: 4', { exact: true })).toBeVisible();
    await detail.getByRole('link', { name: 'Edit schedule' }).click();
    await expect(page).toHaveURL(draftUrl + '/edit');
    await expect(schedule.getByRole('button', { name: /Lower body.*Week 2.*Day 3/ })).toBeVisible();

    const exercisePanel = main.getByRole('region', { name: 'Day exercises' });
    const search = exercisePanel.getByRole('searchbox', { name: 'Search the exercise catalog' });
    const order = exercisePanel.getByRole('list', { name: 'Exercise order' });
    const firstExercise = 'Barbell Bench Press';
    const secondExercise = 'Barbell Back Squat';
    for (const name of [firstExercise, secondExercise]) {
      await search.fill(name);
      await exercisePanel.getByRole('button', { name: 'Find exercises' }).click();
      const add = exercisePanel.getByRole('button', { name: 'Add ' + name, exact: true });
      await add.click();
      await expect(order.getByText(name, { exact: true })).toBeVisible();
      await expect(
        exercisePanel.getByRole('button', { name: 'Added ' + name, exact: true }),
      ).toBeDisabled();
    }

    const squat = order.getByRole('listitem').filter({ hasText: secondExercise });
    const inspector = main.getByRole('region', { name: 'Exercise parameters' });
    const squatSelection = squat.getByRole('button', { name: secondExercise, exact: true });
    await squatSelection.press('Enter');
    await expect(squatSelection).toHaveAttribute('aria-pressed', 'true');
    await expect(inspector.getByRole('group', { name: 'Sets — ' + secondExercise })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 1000 });
    const left = await page.locator('#builder-days').boundingBox();
    const middle = await exercisePanel.boundingBox();
    const right = await inspector.boundingBox();
    expect(
      left &&
        middle &&
        right &&
        left.x < middle.x &&
        middle.x < right.x &&
        Math.abs(left.y - right.y) < 5,
    ).toBeTruthy();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await test.info().attach('focused-builder-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(squatSelection).toHaveAttribute('aria-pressed', 'true');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await main
      .getByRole('navigation', { name: 'Builder panels' })
      .getByRole('link', { name: 'Exercise parameters' })
      .click();
    await expect(
      inspector.getByRole('heading', { name: secondExercise, exact: true }),
    ).toBeInViewport();
    await test
      .info()
      .attach('focused-builder-phone', { body: await page.screenshot(), contentType: 'image/png' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() =>
      history.replaceState(history.state, '', location.pathname + location.search),
    );
    await squat.getByRole('button', { name: 'Move up ' + secondExercise }).press('Enter');
    await expect(order.getByRole('listitem').first()).toContainText(secondExercise);
    await squat.getByRole('checkbox', { name: 'Select ' + secondExercise }).check();
    await exercisePanel.getByRole('button', { name: 'Move selected down' }).click();
    await expect(order.getByRole('listitem').first()).toContainText(firstExercise);
    await squat.getByTestId('exercise-drag-handle').dragTo(order.getByRole('listitem').first());
    await expect(order.getByRole('listitem').first()).toContainText(secondExercise);
    await squat.getByRole('button', { name: 'Edit notes' }).click();
    await inspector
      .getByRole('textbox', { name: 'Exercise notes' })
      .fill('Keep a controlled descent');
    await expect(order.getByRole('button', { name: firstExercise, exact: true })).toBeDisabled();
    await expect(saveDay).toBeDisabled();
    await inspector.getByRole('button', { name: 'Apply notes' }).click();
    await expect(inspector.getByRole('textbox', { name: 'Exercise notes' })).toHaveCount(0);
    await expect(main.getByText('Local commands: 2/50')).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Add set' })).toBeEnabled();
    await saveDraft.click();
    await expect(main.getByText('Schedule saved.', { exact: true })).toBeVisible();

    await page.reload();
    await expect(order.getByRole('listitem').first()).toContainText(secondExercise);
    await expect(inspector.getByText('Keep a controlled descent')).toBeVisible();
    const sets = inspector.getByRole('group', { name: 'Sets — ' + secondExercise });
    await sets.getByRole('button', { name: 'Add set' }).click();
    await sets.getByLabel('Reps (1–1000)').fill('0');
    await sets.getByRole('button', { name: 'Apply set changes' }).click();
    await expect(sets.getByRole('alert')).toContainText('Check numeric ranges');
    await sets.getByLabel('Reps (1–1000)').fill('8');
    await sets.getByLabel('Weight (kg) (0–999999.99)').fill('62.5');
    await sets.getByLabel('RIR (0–10)').fill('2');
    await sets.getByLabel('Set notes').fill('Controlled tempo');
    await expect(saveDay).toBeDisabled();
    await expect(squat.getByRole('button', { name: 'Remove exercise' })).toBeDisabled();
    await sets.getByRole('button', { name: 'Apply set changes' }).click();
    const setOne = sets.getByRole('group', { name: 'Set 1', exact: true });
    const setTwo = sets.getByRole('group', { name: 'Set 2', exact: true });
    await expect(setOne).toContainText('Weight (kg): 62.5');
    await setOne.getByRole('button', { name: 'Duplicate set' }).click();
    await sets.getByLabel('Reps (1–1000)').fill('10');
    await sets.getByRole('button', { name: 'Apply set changes' }).click();
    await expect(setTwo).toContainText('Reps: 10');
    await setTwo.getByLabel('Position Set 2').selectOption('0');
    await expect(setOne).toContainText('Reps: 10');
    await setOne.getByRole('button', { name: 'Edit set' }).click();
    await sets.getByLabel('Weight (kg) (0–999999.99)').fill('');
    await sets.getByRole('button', { name: 'Apply set changes' }).click();
    await expect(setOne).not.toContainText('Weight (kg):');
    await notes.fill('Batch day note');
    await saveDay.click();
    await squat.getByRole('button', { name: 'Edit notes' }).click();
    await inspector
      .getByRole('textbox', { name: 'Exercise notes' })
      .fill('Keep a controlled descent in the batch');
    await inspector.getByRole('button', { name: 'Apply notes' }).click();
    await expect(main.getByText('Local commands: 4/50')).toBeVisible();
    await expect(setTwo.getByRole('button', { name: 'Duplicate set' })).toBeEnabled();
    const batchWrites: unknown[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().endsWith('/draft-content'))
        batchWrites.push(request.postDataJSON());
    });
    await saveDraft.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(main.getByText('Local commands: 0/50')).toBeVisible();
    expect(batchWrites).toHaveLength(1);
    expect(batchWrites[0]).toMatchObject({
      expectedRevision: expect.stringMatching(/^[a-f0-9]{64}$/),
      changes: [
        { kind: 'create-set' },
        { kind: 'create-set' },
        { kind: 'workout' },
        { kind: 'exercise' },
      ],
    });
    await page.reload();
    await expect(notes).toHaveValue('Batch day note');
    await expect(inspector.getByText('Keep a controlled descent in the batch')).toBeVisible();
    await expect(setOne).toContainText('Reps: 10');
    await expect(setOne).not.toContainText('Weight (kg):');
    await expect(setTwo).toContainText('Weight (kg): 62.5');
    await main.getByRole('link', { name: 'Back to program' }).click();
    await main.getByRole('link', { name: 'Program preview' }).click();
    await expect(page).toHaveURL(draftUrl + '/preview');
    await expect(validation.getByText('Structural issues: 1')).toBeVisible();
    await expect(
      validation.getByText(/Barbell Bench Press — Add at least one set to the exercise/),
    ).toBeVisible();
    const previewDay = main.getByRole('article', { name: 'Day 3 · Lower body' });
    await expect(previewDay.getByText('Keep a controlled descent in the batch')).toBeVisible();
    await expect(previewDay.getByText('62.5', { exact: true })).toBeVisible();
    await expect(previewDay.getByText('Controlled tempo', { exact: true })).toHaveCount(2);
    await main.getByRole('link', { name: 'Edit schedule' }).click();
    await expect(page).toHaveURL(draftUrl + '/edit');
    const removeSet = page.waitForEvent('dialog');
    const removingSet = setTwo.getByRole('button', { name: 'Remove set' }).click();
    await (await removeSet).accept();
    await removingSet;
    await expect(setTwo).toHaveCount(0);

    const removeExercise = page.waitForEvent('dialog');
    const removing = squat.getByRole('button', { name: 'Remove exercise' }).click();
    await (await removeExercise).accept();
    await removing;
    await expect(squat).toHaveCount(0);
    await expect(order.getByRole('listitem')).toHaveCount(1);
    await expect(order.getByText(firstExercise, { exact: true })).toBeVisible();

    const dayDelete = page.waitForEvent('dialog');
    const deleting = main.getByRole('button', { name: 'Delete day' }).click();
    await (await dayDelete).accept();
    await deleting;
    await expect(schedule.getByText('Add your first training day.')).toBeVisible();
    expect(dayWrites).toEqual([]);
    await expect(main.getByText('Local commands: 1/50')).toBeVisible();
    await saveDraft.click();
    await expect(main.getByText('Local commands: 0/50')).toBeVisible();
    await main.getByRole('link', { name: 'Back to program' }).click();
    await main.getByRole('link', { name: 'Back to my programs' }).click();
    await expect(main.getByRole('link', { name: title })).toBeVisible();

    const status = main.getByRole('combobox', { name: 'Program status', exact: true });
    const apply = main.getByRole('button', { name: 'Apply' });
    await status.selectOption('PUBLISHED');
    await apply.click();
    await expect(page).toHaveURL(programs + '?status=PUBLISHED');
    await expect(main.getByText('No programs with this status.')).toBeVisible();
    await expect(main.getByRole('link', { name: title })).toHaveCount(0);
    await status.selectOption('DRAFT');
    await apply.click();
    await expect(page).toHaveURL(programs + '?status=DRAFT');
    await expect(main.getByRole('link', { name: title })).toBeVisible();

    await page.goto(programs + '/new');
    await main.getByLabel('Program name').fill('Uncertain draft');
    await page.route('**/backend/v1/training-programs', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 503, json: {} })
        : route.continue(),
    );
    await submit.click();
    await expect(main.getByRole('alert')).toContainText('Check your programs');
    await expect(submit).toBeDisabled();
    await expect(main.getByLabel('Program name')).toHaveValue('Uncertain draft');
    expect(posts).toHaveLength(2);

    const persisted = await withDisposableDatabase((db) =>
      db.query(
        'SELECT v."title", v."description", v."duration_weeks", v."version", v."status" FROM "training_programs" p JOIN "training_program_versions" v ON v."program_id" = p."id" WHERE p."trainer_id" = $1',
        [trainer],
      ),
    );
    expect(persisted.rows).toEqual([
      { title, description: null, duration_weeks: 4, version: 1, status: 'DRAFT' },
    ]);

    await withDisposableDatabase(async (db) => {
      await db.query(
        `WITH fixtures AS (
          INSERT INTO "training_programs" ("id", "trainer_id", "status", "updated_at")
          SELECT gen_random_uuid()::text, $1::text, 'DRAFT', '2026-01-01'::timestamp
          FROM generate_series(1, 12)
          RETURNING "id"
        )
        INSERT INTO "training_program_versions" ("id", "program_id", "version", "status", "title", "updated_at")
        SELECT gen_random_uuid()::text, id, 1, 'DRAFT', 'Older draft', '2026-01-01'::timestamp FROM fixtures`,
        [trainer],
      );
    });
    await page.goto(programs + '?status=DRAFT');
    const list = main.getByRole('list', { name: 'My programs' });
    await expect(list.getByRole('listitem')).toHaveCount(12);
    await expect(list.getByRole('link', { name: title })).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Program pages' })
      .getByRole('link', { name: 'Next' })
      .click();
    await expect(page).toHaveURL(programs + '?status=DRAFT&page=2');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list.getByRole('link', { name: 'Older draft' })).toBeVisible();

    const archived = await page.request.delete(
      origin + '/backend/v1/training-programs/' + draftUrl.split('/').at(-1),
      { headers: { origin } },
    );
    expect(archived.status()).toBe(200);
    await page.goto(draftUrl + '/edit');
    await expect(
      main.getByRole('heading', { name: 'Only drafts have an editable schedule' }),
    ).toBeVisible();
    await expect(main.getByRole('button', { name: 'Apply day changes' })).toHaveCount(0);
    await page.goto(draftUrl + '/preview');
    await expect(main.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(
      main.getByText('This program is archived. Its draft is available for read-only review.', {
        exact: true,
      }),
    ).toBeVisible();
    // All training days were deleted earlier in this scenario; the archived
    // preview must show that saved empty state, not an editable or stale tree.
    await expect(main.getByText('Add your first training day.', { exact: true })).toBeVisible();
    await expect(main.getByRole('link', { name: 'Edit schedule' })).toHaveCount(0);
    await expect(main.getByRole('link', { name: 'Program settings' })).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Publish version' })).toHaveCount(0);
    await expect(validation).toHaveCount(0);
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

test('Trainer Web reconciles a committed draft with an incomplete creation receipt', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const email = 'trainer-receipt-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const title = 'Committed draft ' + randomUUID();
  const main = page.getByRole('main');
  const registered = await page.request.post(origin + '/backend/v1/auth/register', {
    headers: { origin },
    data: { email, password },
  });
  expect(registered.status()).toBe(201);
  const { id: trainer } = (await registered.json()) as { id: string };
  await page.context().clearCookies();
  await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: origin }]);

  try {
    await withDisposableDatabase(async (db) => {
      await db.query(
        'INSERT INTO "users" ("id", "email", "password_hash", "role", "updated_at") VALUES ($1, $2, $3, $4, NOW())',
        [reviewer, reviewer + '@example.test', 'no-usable-password', 'ADMIN'],
      );
      await db.query(
        'INSERT INTO "trainer_profiles" ("id", "user_id", "is_active", "approved_at", "approved_by_id", "updated_at") VALUES ($1, $2, TRUE, NOW(), $3, NOW())',
        [randomUUID(), trainer, reviewer],
      );
    });
    await page.goto(origin + '/login');
    await main.getByLabel('Email address').fill(email);
    await main.getByLabel('Password').fill(password);
    await main.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(origin + '/workspace');
    await page.goto(programs + '/new');
    await main.getByLabel('Program name').fill(title);

    const path = '**/backend/v1/training-programs';
    let posts = 0;
    let original: { id: string; trainerId: string; versions: { id: string }[] } | undefined;
    await page.route(path, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts++;
      const real = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
      expect(real.status()).toBe(201);
      original = await real.json();
      expect(original).toMatchObject({
        trainerId: trainer,
        versions: [{ id: expect.any(String) }],
      });
      // The real API has committed. Corrupt only the browser-facing receipt.
      await route.fulfill({
        response: real,
        json: { ...original, versions: [{ ...original!.versions[0], id: undefined }] },
      });
    });
    const submit = main.getByRole('button', { name: 'Save draft' });
    await submit.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(main.getByRole('alert')).toContainText('Check your programs');
    await expect(submit).toBeDisabled();
    await expect(main.getByRole('link', { name: 'Open draft' })).toHaveCount(0);
    await expect(main.getByRole('status').filter({ hasText: 'Draft saved.' })).toHaveCount(0);
    expect(posts).toBe(1);
    expect(original).toBeDefined();

    const persisted = await withDisposableDatabase((db) =>
      db.query(
        'SELECT p."id" AS program_id, v."id" AS version_id, v."title", v."version", v."status" FROM "training_programs" p JOIN "training_program_versions" v ON v."program_id" = p."id" WHERE p."trainer_id" = $1',
        [trainer],
      ),
    );
    expect(persisted.rows).toEqual([
      {
        program_id: original!.id,
        version_id: original!.versions[0]!.id,
        title,
        version: 1,
        status: 'DRAFT',
      },
    ]);

    await main.getByRole('link', { name: 'View all my programs' }).click();
    await expect(page).toHaveURL(programs + '?status=DRAFT');
    await expect(main.getByRole('link', { name: title })).toBeVisible();
    expect(posts).toBe(1);
    await page.unroute(path);
  } finally {
    await withDisposableDatabase(async (db) => {
      await db.query(
        'DELETE FROM "training_program_versions" WHERE "program_id" IN (SELECT "id" FROM "training_programs" WHERE "trainer_id" = $1)',
        [trainer],
      );
      await db.query('DELETE FROM "training_programs" WHERE "trainer_id" = $1', [trainer]);
      await db.query('DELETE FROM "trainer_profiles" WHERE "user_id" = $1', [trainer]);
      await db.query('DELETE FROM "users" WHERE "id" IN ($1, $2)', [trainer, reviewer]);
    });
  }
});
