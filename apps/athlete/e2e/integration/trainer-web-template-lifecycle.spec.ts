import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const library = origin + '/workspace/templates';
const password = 'BrowserTest123!';

test('Trainer Web manages the lifecycle of a saved template', async ({ page }) => {
  test.setTimeout(180_000);
  const email = 'trainer-template-lifecycle-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignFolder = randomUUID();
  const foreignTemplate = randomUUID();
  const ownFolder = randomUUID();
  const main = page.getByRole('main');

  await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: origin }]);
  await page.goto(library);
  await expect(main.getByRole('heading', { name: 'Sign-in required' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Create folder' })).toHaveCount(0);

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
        'INSERT INTO "template_folders" ("id","owner_id","name","sort_order","updated_at") VALUES ($1,$2,$3,0,NOW())',
        [foreignFolder, foreignTrainer, 'Foreign folder fixture'],
      );
      await db.query(
        'INSERT INTO template_folders (id,owner_id,name,sort_order,updated_at) VALUES ($1,$2,$3,0,NOW())',
        [ownFolder, trainer, 'Destination'],
      );
      await db.query(
        'INSERT INTO "workout_templates" ("id","owner_id","folder_id","title","sort_order","updated_at") VALUES ($1,$2,$3,$4,0,NOW())',
        [foreignTemplate, foreignTrainer, foreignFolder, 'Foreign template fixture'],
      );
    });

    await page.goto(origin + '/login');
    await main.getByLabel('Email address').fill(email);
    await main.getByLabel('Password').fill(password);
    await main.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(origin + '/workspace');

    await page.goto(library + '/' + foreignTemplate + '/manage');
    await expect(main.getByRole('alert')).toHaveText('Template or folder unavailable.');
    await page.goto(library);
    await main.getByRole('link', { name: 'New template' }).click();
    await main.getByLabel('Template name').fill('Original template');
    await main.getByLabel('Template notes').fill('Independent prescription');
    const catalog = await page.request.get(origin + '/backend/v1/exercises?search=bench&limit=20');
    expect(catalog.status()).toBe(200);
    const { data } = (await catalog.json()) as {
      data: Array<{ name: string; slug: string | null }>;
    };
    const exercise = data.find((item) => item.slug === 'barbell-bench-press');
    expect(exercise).toBeDefined();
    await main.getByLabel('Search the exercise catalog').fill(exercise!.name);
    await main.getByRole('button', { name: 'Find exercises' }).click();
    await main
      .getByRole('list', { name: 'Exercise search results' })
      .getByRole('listitem')
      .filter({ hasText: exercise!.name })
      .getByRole('button', { name: 'Add', exact: true })
      .first()
      .click();
    await main.getByRole('button', { name: 'Add set', exact: true }).click();
    await main.getByLabel('Reps', { exact: true }).fill('8');
    await main.getByLabel('Weight (kg)', { exact: true }).fill('62,5');

    await main.getByRole('button', { name: 'Save template', exact: true }).click();
    await expect(main.getByRole('heading', { name: 'Template editor' })).toBeVisible();
    const source = page.url();
    await main.getByRole('link', { name: 'Manage template' }).click();
    await main.getByLabel('Copy name').fill('Independent copy');
    await main.getByRole('button', { name: 'Clone template' }).click();
    await expect(main.getByRole('status')).toHaveText('Operation completed.');
    await main.getByRole('link', { name: 'Open result' }).click();
    await expect(main.getByLabel('Template name')).toHaveValue('Independent copy');
    await expect(main.getByLabel('Template notes')).toHaveValue('Independent prescription');
    await expect(main.getByLabel('Reps', { exact: true })).toHaveValue('8');
    await expect(main.getByLabel('Weight (kg)', { exact: true })).toHaveValue('62.5');
    expect(page.url()).not.toBe(source);
    const copy = page.url();
    await main.getByRole('link', { name: 'Back to library' }).click();
    await main.getByRole('link', { name: 'Template order' }).click();
    await main.getByRole('button', { name: 'Move up: Independent copy' }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await main.getByRole('button', { name: 'Save order' }).click();
    await expect(main.getByRole('status')).toHaveText('Order saved.');
    await page.reload();
    await expect(main.getByRole('listitem').first()).toContainText('Independent copy');
    await page.goto(copy + '/manage');
    page.once('dialog', (dialog) => dialog.accept());
    await main.getByRole('button', { name: 'Archive template' }).click();
    await expect(main.getByRole('status')).toHaveText('Operation completed.');
    await main.getByRole('link', { name: 'Open result' }).click();
    await expect(main.getByText('Archived template — read only.')).toBeVisible();
    await expect(main.getByRole('link', { name: 'Manage template' })).toHaveCount(0);
    await page.goto(source);
    await expect(main.getByLabel('Template name')).toHaveValue('Original template');
    await page.goto(source + '/manage');
    await main.getByLabel('Destination folder').selectOption(ownFolder);
    page.once('dialog', (dialog) => dialog.accept());
    await main.getByRole('button', { name: 'Move template' }).click();
    await expect(main.getByRole('status')).toHaveText('Operation completed.');
    await main.getByRole('link', { name: 'Open result' }).click();
    await main.getByRole('link', { name: 'Back to library' }).click();
    await expect(main.getByRole('heading', { name: 'Original template' })).toBeVisible();
    await expect(page).toHaveURL(library + '?folderId=' + ownFolder);
    await page.goto(source + '/manage');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await withDisposableDatabase(async (db) => {
      await db.query('DELETE FROM workout_templates WHERE owner_id IN ($1,$2)', [
        trainer,
        foreignTrainer,
      ]);
      await db.query('DELETE FROM template_folders WHERE owner_id IN ($1,$2)', [
        trainer,
        foreignTrainer,
      ]);
      await db.query('DELETE FROM trainer_profiles WHERE user_id=$1', [trainer]);
      await db.query('DELETE FROM users WHERE id IN ($1,$2,$3)', [
        trainer,
        foreignTrainer,
        reviewer,
      ]);
    });
  }
});
