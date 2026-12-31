import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import {
  login,
  register as registerAthlete,
  origin as athleteOrigin,
  withDisposableDatabase,
} from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const programs = origin + '/workspace/programs';
const password = 'BrowserTest123!';

test('Trainer Web builds, publishes and reconciles an uncertain assignment of the exact saved version', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const email = 'trainer-assignment-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignProgram = randomUUID();

  const pendingAthlete = randomUUID();
  const relation = randomUUID();
  const pendingRelation = randomUUID();
  const foreignRelation = randomUUID();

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

  const athleteContext = await browser.newContext({ baseURL: athleteOrigin, locale: 'uk-UA' });
  const athletePage = await athleteContext.newPage();
  const { id: athlete, email: athleteEmail } = await registerAthlete(
    athletePage,
    'assigned-athlete',
  );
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
        'INSERT INTO "users" ("id", "email", "password_hash", "role", "updated_at") VALUES ($1,$2,$3,$4,NOW())',
        [pendingAthlete, pendingAthlete + '@example.test', 'no-usable-password', 'ATHLETE'],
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
    await page.goto(programs);
    await main.getByRole('link', { name: 'Create a program draft' }).click();
    await main.getByLabel('Program name').fill(title);
    await main.getByLabel('Duration in weeks (optional)').fill('2');
    const creation = page.waitForResponse(
      (r) => r.url() === backend && r.request().method() === 'POST',
    );
    await main.getByRole('button', { name: 'Save draft', exact: true }).click();
    const created = await creation;
    expect(created.status()).toBe(201);
    const program = (await created.json()) as { id: string; versions: Array<{ id: string }> };
    const versionId = program.versions[0]!.id;
    const detail = programs + '/' + program.id;
    const versionPath = backend + '/' + program.id + '/versions/' + versionId;
    const assignPath = detail + '/versions/' + versionId + '/assign';
    // Check draft ineligibility separately without interrupting the editor journey.
    const draftCheck = await page.context().newPage();
    try {
      await draftCheck.goto(assignPath);
      await expect(
        draftCheck.getByRole('heading', { name: 'This program cannot be assigned.' }),
      ).toBeVisible();
      await expect(draftCheck.getByText(athleteEmail)).toHaveCount(0);
    } finally {
      await draftCheck.close();
    }

    await main.getByRole('link', { name: 'Open draft' }).click();
    await main.getByRole('link', { name: 'Edit schedule' }).click();
    const mutations: string[] = [];
    page.on('request', (request) => {
      if (
        request.url().startsWith(versionPath + '/') &&
        ['POST', 'PATCH', 'DELETE'].includes(request.method())
      )
        mutations.push(request.method() + ' ' + request.url().slice(versionPath.length));
    });
    await main.getByLabel('Day name').fill('Upper body');
    await main.getByRole('button', { name: 'Apply day changes' }).click();
    const panel = main.getByRole('region', { name: 'Day exercises' });
    const name = 'Barbell Bench Press';
    await panel.getByRole('searchbox', { name: 'Search the exercise catalog' }).fill(name);
    await panel.getByRole('button', { name: 'Find exercises' }).click();
    await panel.getByRole('button', { name: 'Add ' + name, exact: true }).click();
    const sets = main.getByRole('group', { name: 'Sets — ' + name });
    await sets.getByRole('button', { name: 'Add set' }).click();
    await sets.getByLabel('Reps (1–1000)').fill('8');
    await sets.getByLabel('Weight (kg) (0–999999.99)').fill('62.5');
    await sets.getByLabel('Set notes').fill('Original prescription');
    await sets.getByRole('button', { name: 'Apply set changes' }).click();
    await expect(main.getByText('Local commands: 3/50')).toBeVisible();
    expect(mutations).toEqual([]);
    await main.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(main.getByText('Local commands: 0/50')).toBeVisible();
    await main.getByRole('link', { name: 'Program preview' }).click();
    await expect(main.getByText('Original prescription')).toBeVisible();
    const validation = main.getByRole('region', { name: 'Pre-publication validation' });
    await validation.getByRole('button', { name: 'Publish version' }).click();
    await expect(validation.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await validation.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(validation.getByRole('status')).toHaveText('Version published.');
    expect(mutations).toEqual(['PATCH /draft-content', 'POST /publish-reviewed']);
    const assign = validation.getByRole('link', { name: 'Assign program', exact: true });
    await page.keyboard.press('Tab');
    await expect(assign).toBeFocused();
    await assign.press('Enter');
    await expect(page).toHaveURL(assignPath);
    // Actual API returns empty out-of-range pages with total/skip metadata.
    // Recovery keeps the fixed resource, discards stale selected IDs and never commits.
    await page.goto(assignPath + '?page=5&relationId=' + relation);
    await expect(main.getByText('No clients on this page.')).toBeVisible();
    await expect(main.getByRole('button', { name: 'Assign version to client' })).toHaveCount(0);
    const previousClientPage = main
      .getByRole('navigation', { name: 'Client pages' })
      .getByRole('link', { name: 'Previous' });
    await expect(previousClientPage).toHaveAttribute('href', new URL(assignPath).pathname);
    await previousClientPage.click();
    await expect(page).toHaveURL(assignPath);

    const chooserPath = new URL('/workspace/clients/' + relation + '/select-program', assignPath)
      .href;
    await page.goto(chooserPath + '?page=5&programId=' + program.id + '&versionId=' + versionId);
    await expect(
      main.getByText('No programs on this page. Return to an earlier page.'),
    ).toBeVisible();
    await expect(main.getByRole('button', { name: 'Assign version to client' })).toHaveCount(0);
    const previousProgramPage = main
      .getByRole('navigation', { name: 'Published program pages' })
      .getByRole('link', { name: 'Previous' });
    await expect(previousProgramPage).toHaveAttribute(
      'href',
      new URL(chooserPath).pathname + '?page=1',
    );
    await previousProgramPage.click();
    await expect(page).toHaveURL(chooserPath + '?page=1');
    await expect(main.getByRole('list', { name: 'Published programs' })).toBeVisible();
    await page.goto(assignPath);

    const list = main.getByRole('list', { name: 'Active clients' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list.getByText(athleteEmail)).toBeVisible();
    await expect(main.getByText(pendingAthlete + '@example.test')).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Assign version to client' })).toHaveCount(0);
    // Simulate a concurrent newer draft while the client picker is open.
    const clone = await page.request.post(backend + '/' + program.id + '/versions/drafts', {
      headers: { origin },
    });
    expect(clone.status()).toBe(201);
    const cloned = (await clone.json()) as { id: string; version: number };
    expect(cloned.version).toBe(2);
    await list.getByRole('link', { name: 'Select client' }).click();
    const confirmation = main.getByRole('region', { name: 'Confirm assignment' });
    await expect(confirmation.getByText('Selected client: ' + athleteEmail)).toBeVisible();
    await expect(confirmation.getByText(/Selected version:.*Version 1/)).toBeVisible();
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/assignments'))
        writes.push(request.url());
    });
    // Commit the real assignment, then corrupt only its returned collaboration
    // status. The response must not turn an ambiguous write into a success.
    const assignmentPath = versionPath + '/assignments';
    await page.route(assignmentPath, async (route) => {
      expect(route.request().method()).toBe('POST');
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
      expect(response.status()).toBe(201);
      const receipt = await response.json();
      expect(receipt).toMatchObject({
        status: 'ACTIVE',
        trainerAthleteId: relation,
        versionId,
        athleteId: athlete,
        assignedById: trainer,
        trainerAthlete: { id: relation, status: 'ACTIVE', trainerId: trainer, athleteId: athlete },
        version: {
          id: versionId,
          status: 'PUBLISHED',
          program: { id: program.id, trainerId: trainer, status: 'PUBLISHED' },
        },
      });
      await route.fulfill({
        response,
        json: { ...receipt, trainerAthlete: { ...receipt.trainerAthlete, status: 'TERMINATED' } },
      });
    });
    const submit = confirmation.getByRole('button', { name: 'Assign version to client' });
    await submit.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(confirmation.getByRole('status')).toContainText('may have succeeded');
    await expect(confirmation.getByRole('status')).not.toContainText('Program assigned.');
    await expect(submit).toBeDisabled();
    await expect(confirmation.getByText(/No automatic retry/)).toBeVisible();
    expect(writes).toEqual([assignmentPath]);
    await page.unroute(assignmentPath);
    await confirmation.getByRole('link', { name: 'Review client assignments' }).click();
    await expect(page).toHaveURL(origin + '/workspace/clients/' + relation);
    await expect(
      main.getByRole('list', { name: 'Assigned programs' }).getByText(title),
    ).toBeVisible();
    expect(writes).toEqual([assignmentPath]);
    await withDisposableDatabase(async (db) => {
      const result = await db.query(
        'SELECT "version_id","status" FROM "training_program_assignments" WHERE "trainer_athlete_id"=$1',
        [relation],
      );
      expect(result.rows).toEqual([{ version_id: versionId, status: 'ACTIVE' }]);
    });
    const completed = main
      .getByRole('region', { name: 'Completed workouts (30 days)' })
      .getByText('0', { exact: true });
    await expect(completed).toBeVisible();
    await login(athletePage, athleteEmail, 'ATHLETE');
    await athletePage.setViewportSize({ width: 390, height: 844 });
    await athletePage.goto('/athlete/programs');
    const card = athletePage.getByRole('article').filter({ hasText: title });
    const openDays = card.getByRole('button', { name: 'Переглянути тренування' });
    await openDays.click();
    const plan = card.getByRole('button', {
      name: /Запланувати тренування: Тиждень 1 · День 1 — Upper body/,
    });
    const keys: string[] = [];
    // Lose a committed response. Reload must not replay a write.
    await athletePage.route('**/backend/v1/workouts/from-program', async (route) => {
      keys.push(route.request().headers()['idempotency-key']!);
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      if (keys.length === 1) await route.abort();
      else await route.fulfill({ response });
    });
    await card.getByRole('link', { name: 'Деталі програми' }).click();
    await expect(athletePage).toHaveURL(/\/athlete\/programs\/[a-f0-9-]+$/);
    const previewUrl = athletePage.url();
    const schedule = athletePage.getByRole('region', { name: 'Розклад' });
    await expect(schedule.getByRole('heading', { name: 'Barbell Bench Press' })).toBeVisible();
    await expect(schedule).toContainText('8 повт.');
    await expect(schedule).toContainText('62.5 кг');
    await expect(schedule).toContainText('Original prescription');
    await schedule.getByRole('button', { name: /Запланувати тренування:/ }).click();
    await expect(schedule.getByRole('alert')).toContainText('Результат не підтверджено');
    await athletePage.reload();
    await expect(
      athletePage.getByRole('region', { name: 'Мої тренування за програмою' }),
    ).toContainText('Заплановано');
    await athletePage.getByRole('link', { name: /← Мої програми/ }).click();
    await openDays.click();
    await expect(plan).toBeVisible();
    expect(keys).toHaveLength(1);
    await plan.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await card.getByRole('link', { name: 'Відкрити тренування' }).click();
    await expect(athletePage).toHaveURL(/\/workouts\/[\da-f-]+$/);
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0]]);
    const workoutId = new URL(athletePage.url()).pathname.split('/').at(-1)!;
    await athletePage.getByRole('button', { name: 'Розпочати тренування' }).click();
    await expect(athletePage.getByRole('button', { name: 'Записати результат' })).toBeVisible();
    await athletePage.goto(previewUrl);
    const resume = athletePage.getByRole('link', { name: 'Продовжити: Upper body' });
    await expect(resume).toHaveAttribute('href', '/workouts/' + workoutId);
    await resume.click();
    await athletePage.getByRole('button', { name: 'Записати результат' }).click();
    const form = athletePage.getByRole('form', { name: 'Запис результатів підходу' });
    await form.getByLabel('Повторення', { exact: true }).fill('7');
    await form.getByLabel('Вага (кг)').fill('60');
    await form.getByRole('button', { name: 'Позначити виконаним' }).click();
    const finish = athletePage.getByRole('button', { name: 'Завершити тренування' });
    await expect(finish).toBeVisible();
    const refresh = main.getByRole('link', { name: 'Refresh progress' });
    await refresh.click();
    await expect(completed).toBeVisible();
    await finish.click();
    const finished = athletePage.waitForResponse(
      (r) =>
        r.url().endsWith('/workouts/' + workoutId + '/complete') && r.request().method() === 'POST',
    );
    await athletePage
      .getByRole('group', { name: 'Підтвердження дії' })
      .getByRole('button', { name: 'Підтвердити' })
      .click();
    expect((await finished).status()).toBe(200);
    await athletePage.goto(previewUrl);
    await expect(
      athletePage.getByRole('region', { name: 'Мої тренування за програмою' }),
    ).toContainText('Виконано');
    await expect(resume).toHaveCount(0);
    expect(keys).toHaveLength(2);
    await withDisposableDatabase(async (db) => {
      const rows = await db.query('SELECT id,status FROM workouts WHERE athlete_id=$1', [athlete]);
      expect(rows.rows).toEqual([{ id: workoutId, status: 'COMPLETED' }]);
    });
    // An old bookmarked assignment page must recover without a new write
    // or exposing data from another client. Progress remains independently valid.
    const clientPath = origin + '/workspace/clients/' + relation;
    await page.goto(clientPath + '?assignmentsPage=10000');
    await expect(
      main.getByText('No assignments on this page. Return to an earlier page.'),
    ).toBeVisible();
    const pagination = main.getByRole('navigation', { name: 'Assigned programs pages' });
    await expect(pagination.getByRole('link', { name: 'Next' })).toHaveCount(0);
    await expect(pagination.getByRole('link', { name: 'Previous' })).toHaveAttribute(
      'href',
      '/workspace/clients/' + relation + '?assignmentsPage=1',
    );
    await pagination.getByRole('link', { name: 'Previous' }).click();
    await expect(page).toHaveURL(clientPath + '?assignmentsPage=1');
    await expect(
      main.getByRole('list', { name: 'Assigned programs' }).getByText(title),
    ).toBeVisible();
    expect(writes).toEqual([assignmentPath]);
    await expect(
      main
        .getByRole('region', { name: 'Completed workouts (30 days)' })
        .getByText('1', { exact: true }),
    ).toBeVisible();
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
    await expect(page).toHaveURL(assignPath);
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
    await page.goto(origin + '/workspace/clients/' + relation);
    await expect(main.getByRole('region', { name: 'Completed workouts (30 days)' })).toHaveCount(0);
    await expect(main.getByText(athleteEmail)).toHaveCount(0);
    const archive = await page.request.delete(backend + '/' + program.id, { headers: { origin } });
    expect(archive.status()).toBe(200);
    await page.goto(assignPath);
    await expect(
      main.getByRole('heading', { name: 'This program cannot be assigned.' }),
    ).toBeVisible();
    await page.goto(detail + '/versions/' + versionId);
    await expect(main.getByRole('link', { name: 'Assign program', exact: true })).toHaveCount(0);
  } finally {
    await athleteContext.close();
    await withDisposableDatabase(async (db) => {
      await db.query('DELETE FROM workouts WHERE athlete_id=$1', [athlete]);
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
