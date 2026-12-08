import { expect, test } from '@playwright/test';
import { register, login, origin } from '../support/real-api-accounts';

test('Athlete clones, reorders, moves and archives independent own templates', async ({ page }) => {
  test.setTimeout(120_000);
  const account = await register(page, 'browser-template-lifecycle');
  await login(page, account.email, 'ATHLETE');
  await page.context().addCookies([{ name: 'gym-locale', value: 'en', url: origin }]);
  const path = '/workouts/my-templates',
    api = '/backend/v1';
  const main = page.getByRole('main');
  const folderResponse = await page.request.post(api + '/template-folders', {
    headers: { origin },
    data: { name: 'Destination folder' },
  });
  expect(folderResponse.status()).toBe(201);
  const folder = await folderResponse.json();
  const catalog = await page.request.get(api + '/exercises?search=bench&limit=20');
  expect(catalog.status()).toBe(200);
  const exercise = (await catalog.json()).data.find(
    (row: { slug: string | null }) => row.slug === 'barbell-bench-press',
  );
  expect(exercise).toBeDefined();
  const created = await page.request.post(api + '/workout-templates', {
    headers: { origin },
    data: {
      title: 'Original strength',
      notes: 'Independent plan',
      exercises: [
        {
          exerciseId: exercise.id,
          sets: [{ plannedReps: 8, plannedWeightKg: 62.5, restSeconds: 0, targetRir: 0 }],
        },
      ],
    },
  });
  expect(created.status()).toBe(201);
  const source = await created.json();
  const detail = path + '/' + source.template.id;
  await page.goto(detail);
  await main.getByRole('link', { name: 'Manage template' }).click();
  await main.getByLabel('Copy name').fill('Strength copy');
  await main.getByRole('button', { name: 'Clone template' }).click();
  await expect(main.getByRole('status')).toHaveText('Operation completed.');
  await main.getByRole('link', { name: 'Open result' }).click();
  await expect(main.getByRole('heading', { name: 'Strength copy' })).toBeVisible();
  await expect(main.getByText('62.5', { exact: true })).toBeVisible();
  const copyPath = new URL(page.url()).pathname;
  const copyId = copyPath.split('/').at(-1)!;
  const copy = await (await page.request.get(api + '/workout-templates/' + copyId)).json();
  expect(copy.template.exercises[0].id).not.toBe(source.template.exercises[0].id);
  expect(copy.template.exercises[0].sets[0].id).not.toBe(source.template.exercises[0].sets[0].id);
  await main.getByRole('link', { name: 'Back to my templates' }).click();
  await main.getByRole('link', { name: 'Template order' }).click();
  await main.getByRole('button', { name: 'Move up: Strength copy' }).click();
  page.on('dialog', (dialog) => dialog.accept());
  await main.getByRole('button', { name: 'Save order' }).click();
  await expect(main.getByRole('status')).toHaveText('Order saved.');
  await page.reload();
  await expect(main.getByRole('listitem').first()).toContainText('Strength copy');
  await page.goto(copyPath + '/manage');
  await main.getByLabel('Destination folder').selectOption(folder.id);
  await main.getByRole('button', { name: 'Move template' }).click();
  await expect(main.getByRole('status')).toHaveText('Operation completed.');
  await main.getByRole('link', { name: 'Open result' }).click();
  const backToFolder = main.getByRole('link', { name: 'Back to my templates' });
  await expect(backToFolder).toHaveAttribute('href', path + '?folderId=' + folder.id);
  await page.goto((await backToFolder.getAttribute('href'))!);
  await expect(main.getByRole('heading', { name: 'Destination folder' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Strength copy' })).toBeVisible();
  await page.goto(copyPath + '/manage');
  await main.getByRole('button', { name: 'Archive template' }).click();
  await expect(main.getByRole('status')).toHaveText('Operation completed.');
  await main.getByRole('link', { name: 'Open result' }).click();
  await expect(main.getByText('Archived template is read-only.')).toBeVisible();
  await expect(main.getByRole('link', { name: 'Manage template' })).toHaveCount(0);
  await page.goto(detail);
  await expect(main.getByRole('heading', { name: 'Original strength' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await main.getByRole('link', { name: 'Manage template' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
