import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const library = origin + '/workspace/templates';
const password = 'BrowserTest123!';

test('Trainer Web manages own template folders and reads scoped templates', async ({ page }) => {
  test.setTimeout(180_000);
  const email = 'trainer-template-library-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const foreignFolder = randomUUID();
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
        'INSERT INTO "workout_templates" ("id","owner_id","folder_id","title","sort_order","updated_at") VALUES ($1,$2,$3,$4,0,NOW())',
        [randomUUID(), foreignTrainer, foreignFolder, 'Foreign template fixture'],
      );
    });

    await page.goto(origin + '/login');
    await main.getByLabel('Email address').fill(email);
    await main.getByLabel('Password').fill(password);
    await main.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(origin + '/workspace');

    await page.goto(library);
    await expect(main.getByRole('heading', { name: 'Template library' })).toBeVisible();
    await expect(main.getByText('No folders.')).toBeVisible();
    await expect(main.getByText('No templates.')).toBeVisible();
    await expect(main.getByText('Foreign folder fixture')).toHaveCount(0);
    await page.goto(library + '?folderId=' + foreignFolder);
    await expect(main.getByRole('alert')).toHaveText('Folder unavailable or not found.');
    await page.goto(library);
    const folders = main.getByRole('complementary', { name: 'Folders' });
    const create = folders.getByRole('button', { name: 'Create folder' });
    const reload = () => folders.getByRole('button', { name: 'Reload library' }).click();
    const saved = () =>
      expect(folders.getByRole('status')).toHaveText('Change saved. Reload the list.');
    const requests: string[] = [];
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        new URL(request.url()).pathname === '/backend/v1/template-folders'
      )
        requests.push(request.url());
    });
    await folders.getByLabel('Folder name').fill('Strength');
    await create.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await saved();
    expect(requests).toHaveLength(1);
    await reload();
    await expect(folders.getByRole('link', { name: 'Strength', exact: true })).toBeVisible();
    await folders.getByLabel('Folder name').fill('Cardio');
    await create.click();
    await saved();
    await reload();
    const cardio = folders
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name: 'Cardio', exact: true }) });
    await cardio.getByRole('button', { name: 'Move up: Cardio' }).click();
    await saved();
    await reload();
    await expect(folders.getByRole('listitem').first().getByRole('link')).toHaveText('Cardio');
    const strength = folders
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name: 'Strength', exact: true }) });
    await strength.getByRole('button', { name: 'Rename', exact: true }).click();
    await strength.getByLabel('Folder name').fill('Strength updated');
    await strength.getByRole('button', { name: 'Save', exact: true }).click();
    await saved();
    await reload();
    await expect(
      folders.getByRole('link', { name: 'Strength updated', exact: true }),
    ).toBeVisible();
    const target = await withDisposableDatabase(async (db) => {
      const result = await db.query(
        'SELECT id FROM template_folders WHERE owner_id=$1 AND name=$2',
        [trainer, 'Strength updated'],
      );
      const id = String(result.rows[0]!.id);
      await db.query(
        'INSERT INTO workout_templates (id,owner_id,folder_id,title,sort_order,updated_at) VALUES ($1,$2,$3,$4,0,NOW())',
        [randomUUID(), trainer, id, 'Own template'],
      );
      return id;
    });
    await folders.getByRole('link', { name: 'Strength updated', exact: true }).click();
    await expect(main.getByRole('heading', { name: 'Own template' })).toBeVisible();
    await expect(main.getByText('Foreign template fixture')).toHaveCount(0);
    const updated = folders
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name: 'Strength updated', exact: true }) });
    page.once('dialog', (dialog) => dialog.accept());
    await updated.getByRole('button', { name: 'Archive folder' }).click();
    await expect(folders.getByRole('alert')).toContainText('folder contains active templates');
    await reload();
    await expect(main.getByRole('heading', { name: 'Own template' })).toBeVisible();
    await withDisposableDatabase(async (db) => {
      await db.query(
        'UPDATE workout_templates SET archived_at=NOW() WHERE owner_id=$1 AND folder_id=$2',
        [trainer, target],
      );
    });
    page.once('dialog', (dialog) => dialog.accept());
    await updated.getByRole('button', { name: 'Archive folder' }).click();
    await saved();
    await reload();
    await expect(folders.getByRole('link', { name: 'Strength updated', exact: true })).toHaveCount(
      0,
    );
    await folders.getByRole('link', { name: 'Archived', exact: true }).click();
    await folders.getByRole('link', { name: 'Strength updated', exact: true }).click();
    await expect(main.getByRole('heading', { name: 'Own template' })).toBeVisible();
    await expect(folders.getByRole('button', { name: 'Archive folder' })).toHaveCount(0);

    // Both independent pagination axes can outlive a shrinking collection.
    const base = library + '?folderId=' + target + '&folderStatus=archived';
    await page.goto(base + '&folderPage=10000&status=archived&page=10000');
    await expect(main.getByText('No items on this page. Return to a previous page.')).toHaveCount(
      2,
    );
    const previousFolder = folders
      .getByRole('navigation', { name: 'Folders' })
      .getByRole('link', { name: 'Previous' });
    await expect(previousFolder).toHaveAttribute(
      'href',
      new URL(base + '&status=archived&page=10000').pathname +
        new URL(base + '&status=archived&page=10000').search,
    );
    await previousFolder.click();
    await expect(page).toHaveURL(base + '&status=archived&page=10000');
    await expect(
      folders.getByRole('link', { name: 'Strength updated', exact: true }),
    ).toBeVisible();
    const previousTemplate = main
      .getByRole('navigation', { name: 'Program pages' })
      .getByRole('link', { name: 'Previous' });
    await previousTemplate.click();
    await expect(page).toHaveURL(base + '&status=archived');
    await expect(main.getByRole('heading', { name: 'Own template' })).toBeVisible();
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
