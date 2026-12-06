import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const programs = origin + '/workspace/programs';
const password = 'BrowserTest123!';

test('Trainer Web lists, filters and creates owned program drafts', async ({ page }) => {
  test.setTimeout(150_000);
  const email = 'trainer-library-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignProgram = randomUUID();
  const title = 'Starter program ' + randomUUID();
  const description = 'Three weekly training sessions';

  await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: origin }]);
  await page.goto(programs + '/new');
  await expect(page.getByRole('heading', { name: 'Sign-in required' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0);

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
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(origin + '/workspace');

    await page.getByRole('link', { name: 'View all my programs' }).click();
    await expect(page.getByRole('heading', { name: 'My programs' })).toBeVisible();
    await expect(page.getByRole('main').getByText('No programs yet.')).toBeVisible();
    await expect(page.getByText('Foreign library fixture')).toHaveCount(0);
    await page.goto(programs + '/' + foreignProgram);
    await expect(page.getByRole('heading', { name: 'Program not found' })).toBeVisible();

    await page.goto(programs);
    await page.getByRole('link', { name: 'Create a program draft' }).click();
    const submit = page.getByRole('button', { name: 'Save draft' });
    await submit.click();
    await expect(page.getByText('Enter a name between 2 and 120 characters.')).toBeVisible();
    await page.getByLabel('Program name').fill(title);
    await page.getByLabel('Description (optional)').fill(description);
    await page.getByLabel('Duration in weeks (optional)').fill('6');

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
    await expect(page.getByRole('status').filter({ hasText: 'Draft saved.' })).toBeVisible();
    expect(posts).toEqual(['/backend/v1/training-programs']);

    await page.getByRole('link', { name: 'Open draft' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByText(description)).toBeVisible();
    await expect(page.getByText('Duration in weeks: 6')).toBeVisible();
    await page.getByRole('link', { name: 'Back to my programs' }).click();
    await expect(page.getByRole('link', { name: title })).toBeVisible();

    const main = page.getByRole('main');
    const status = main.getByRole('combobox', { name: 'Program status', exact: true });
    const apply = main.getByRole('button', { name: 'Apply' });
    await status.selectOption('PUBLISHED');
    await apply.click();
    await expect(page).toHaveURL(programs + '?status=PUBLISHED');
    await expect(main.getByText('No programs with this status.')).toBeVisible();
    await expect(page.getByRole('link', { name: title })).toHaveCount(0);
    await status.selectOption('DRAFT');
    await apply.click();
    await expect(page).toHaveURL(programs + '?status=DRAFT');
    await expect(page.getByRole('link', { name: title })).toBeVisible();

    await page.goto(programs + '/new');
    await page.getByLabel('Program name').fill('Uncertain draft');
    await page.route('**/backend/v1/training-programs', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 503, json: {} })
        : route.continue(),
    );
    await submit.click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Check your programs');
    await expect(submit).toBeDisabled();
    await expect(page.getByLabel('Program name')).toHaveValue('Uncertain draft');
    expect(posts).toHaveLength(2);

    const persisted = await withDisposableDatabase((db) =>
      db.query(
        'SELECT v."title", v."description", v."version", v."status" FROM "training_programs" p JOIN "training_program_versions" v ON v."program_id" = p."id" WHERE p."trainer_id" = $1',
        [trainer],
      ),
    );
    expect(persisted.rows).toEqual([{ title, description, version: 1, status: 'DRAFT' }]);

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
    const list = page.getByRole('list', { name: 'My programs' });
    await expect(list.getByRole('listitem')).toHaveCount(12);
    await expect(list.getByRole('link', { name: title })).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Program pages' })
      .getByRole('link', { name: 'Next' })
      .click();
    await expect(page).toHaveURL(programs + '?status=DRAFT&page=2');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list.getByRole('link', { name: 'Older draft' })).toBeVisible();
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
