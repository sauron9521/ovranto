import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { withDisposableDatabase } from '../support/real-api-accounts';

const origin = 'http://localhost:3202';
const library = origin + '/workspace/templates';
const password = 'BrowserTest123!';

test('Trainer grants and revokes a reviewed template share', async ({ page }) => {
  test.setTimeout(180_000);
  const email = 'trainer-template-sharing-' + randomUUID() + '@example.test';
  const reviewer = randomUUID();
  const foreignTrainer = randomUUID();
  const athlete = randomUUID();
  const pendingAthlete = randomUUID();
  const relation = randomUUID();
  const pendingRelation = randomUUID();
  const foreignRelation = randomUUID();
  const athleteEmail = athlete + '@example.test';
  const main = page.getByRole('main');

  await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: origin }]);
  await page.goto(library + '/shares');
  await expect(main.getByRole('heading', { name: 'Sign-in required' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Revoke share' })).toHaveCount(0);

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
    });

    await page.goto(origin + '/login');
    await main.getByLabel('Email address').fill(email);
    await main.getByLabel('Password').fill(password);
    await main.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(origin + '/workspace');

    const backend = origin + '/backend/v1';
    const catalog = await page.request.get(backend + '/exercises?search=bench&limit=20');
    expect(catalog.status()).toBe(200);
    const data = (await catalog.json()).data as Array<{ id: string; slug: string | null }>;
    const exercise = data.find((item) => item.slug === 'barbell-bench-press');
    expect(exercise).toBeDefined();
    const created = await page.request.post(backend + '/workout-templates', {
      headers: { origin },
      data: {
        title: 'Shareable strength',
        exercises: [
          { exerciseId: exercise!.id, sets: [{ plannedReps: 8, plannedWeightKg: 62.5 }] },
        ],
      },
    });
    expect(created.status()).toBe(201);
    const source = await created.json();
    const sharePath = library + '/' + source.template.id + '/share';
    await page.goto(sharePath + '?page=10000&relationId=' + relation);
    await expect(
      main.getByText('No clients on this page. Return to a previous page.'),
    ).toBeVisible();
    await expect(main.getByRole('button', { name: 'Share template' })).toHaveCount(0);
    const previousClient = main
      .getByRole('navigation', { name: 'Active clients' })
      .getByRole('link', { name: 'Previous' });
    await expect(previousClient).toHaveAttribute('href', new URL(sharePath).pathname + '?page=1');
    await previousClient.click();
    await expect(page).toHaveURL(sharePath + '?page=1');
    await expect(main.getByText(athleteEmail, { exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Share template' })).toHaveCount(0);

    await page.goto(sharePath + '?relationId=' + foreignRelation);
    await expect(main.getByText('The selected client is unavailable on this page.')).toBeVisible();
    await expect(main.getByRole('button', { name: 'Share template' })).toHaveCount(0);
    await expect(main.getByText(pendingAthlete + '@example.test')).toHaveCount(0);
    await main.getByRole('link', { name: 'Choose client' }).click();
    await expect(main.getByRole('heading', { name: athleteEmail })).toBeVisible();
    await expect(main.getByText('Weight (kg): 62.5', { exact: false })).toBeVisible();
    const writes: string[] = [];
    page.on('request', (request) => {
      if (
        ['POST', 'DELETE'].includes(request.method()) &&
        new URL(request.url()).pathname.startsWith('/backend/v1/template-shares')
      )
        writes.push(request.method());
    });
    page.on('dialog', (dialog) => dialog.accept());
    await main.getByRole('button', { name: 'Share template' }).click();
    await expect(main.getByRole('status')).toHaveText('Share granted.');
    expect(writes).toEqual(['POST']);
    await page.goto(library + '/shares?page=10000');
    await expect(main.getByText('No items on this page. Return to a previous page.')).toBeVisible();
    await expect(main.getByRole('button', { name: 'Revoke share' })).toHaveCount(0);
    const previousReceipt = main
      .getByRole('navigation', { name: 'Issued shares' })
      .getByRole('link', { name: 'Previous' });
    await expect(previousReceipt).toHaveAttribute('href', '/workspace/templates/shares?page=1');
    await previousReceipt.click();
    await expect(page).toHaveURL(library + '/shares?page=1');
    await expect(main.getByRole('heading', { name: 'Not revoked' })).toBeVisible();
    await expect(main.getByText(source.revision, { exact: true })).toBeVisible();
    await main.getByRole('button', { name: 'Revoke share' }).click();
    await expect(main.getByRole('status')).toHaveText('Share revoked.');
    expect(writes).toEqual(['POST', 'DELETE']);
    await page.reload();
    await expect(main.getByRole('heading', { name: 'Revoked', exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Revoke share' })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await withDisposableDatabase(async (db) => {
      await db.query('DELETE FROM workout_template_shares WHERE trainer_id=$1', [trainer]);
      await db.query('DELETE FROM workout_templates WHERE owner_id=$1', [trainer]);
      await db.query('DELETE FROM trainer_athletes WHERE id IN ($1,$2,$3)', [
        relation,
        pendingRelation,
        foreignRelation,
      ]);
      await db.query('DELETE FROM trainer_profiles WHERE user_id=$1', [trainer]);
      await db.query('DELETE FROM users WHERE id IN ($1,$2,$3,$4,$5)', [
        trainer,
        foreignTrainer,
        reviewer,
        athlete,
        pendingAthlete,
      ]);
    });
  }
});
