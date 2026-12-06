import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const webOrigin = 'http://127.0.0.1:3200';
const password = 'BrowserTest123!';

async function signInNewAthlete(page: Page) {
  const email = 'browser-exercise-' + randomUUID() + '@example.test';
  await page.goto('/login');

  // Every test account is unique and lives only in the disposable *_test DB.
  const registration = await page.request.post('/backend/auth/register', {
    data: { email, password },
    headers: { origin: webOrigin },
  });
  expect(registration.status()).toBe(201);
  await page.context().clearCookies();

  await page.getByLabel('Електронна пошта').fill(email);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const me = await page.request.get('/backend/users/me');
  expect(me.status()).toBe(200);
  const user: { id: string } = await me.json();
  return user.id;
}

async function createPrivateExercise(page: Page) {
  const ownerId = await signInNewAthlete(page);
  const name = 'Browser private exercise ' + randomUUID();

  await page.goto('/exercises/new');
  await expect(page.getByRole('heading', { name: 'Створити власну вправу' })).toBeVisible();
  await page.locator('#create-exercise-name').fill(name);
  await page.locator('#create-exercise-description').fill('Private exercise regression fixture');
  await page.locator('#create-exercise-muscle').selectOption('chest');
  await page.getByRole('button', { name: 'Додати групу' }).click();
  await page.getByLabel('Barbell', { exact: true }).check();
  await page.locator('#create-exercise-visibility').selectOption('PRIVATE');

  await page.getByRole('button', { name: 'Створити вправу' }).click();
  await expect(page).toHaveURL(/\/exercises\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name })).toBeVisible();

  const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  return { id, name, ownerId };
}

async function readExercise(page: Page, id: string) {
  const response = await page.request.get('/backend/exercises/' + id);
  expect(response.status()).toBe(200);
  return response.json();
}

test('real API: athlete creates and edits a private exercise with persisted taxonomy', async ({
  page,
}) => {
  const taxonomyResources = ['muscle-groups', 'equipment'] as const;
  const taxonomyResponses = taxonomyResources.map((resource) =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/backend/v1/exercises/${resource}` &&
        response.request().method() === 'GET',
    ),
  );
  const [{ id, name, ownerId }, ...versioned] = await Promise.all([
    createPrivateExercise(page),
    ...taxonomyResponses,
  ]);

  for (const [index, resource] of taxonomyResources.entries()) {
    expect(versioned[index].status()).toBe(200);
    const legacy = await page.request.get(`/backend/exercises/${resource}`);
    expect(legacy.status()).toBe(200);
    expect(await versioned[index].json()).toEqual(await legacy.json());
  }

  const created = await readExercise(page, id);
  const versionedDetail = await page.request.get('/backend/v1/exercises/' + id);
  expect(versionedDetail.status()).toBe(200);
  expect(await versionedDetail.json()).toEqual(created);

  const unsupportedPath = '/v2/exercises/' + id;
  const unsupported = await page.request.get('/backend' + unsupportedPath);
  expect(unsupported.status()).toBe(404);
  expect(await unsupported.json()).toMatchObject({ message: 'Cannot GET ' + unsupportedPath });

  expect(created).toMatchObject({
    id,
    name,
    createdById: ownerId,
    source: 'ATHLETE_CUSTOM',
    visibility: 'PRIVATE',
    isArchived: false,
    muscleGroups: [{ role: 'PRIMARY', muscleGroup: { slug: 'chest' } }],
    equipment: [{ equipment: { slug: 'barbell' } }],
  });

  await page.getByRole('button', { name: 'Редагувати', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Редагування вправи' });
  const updatedName = name + ' updated';
  await editor.getByLabel('Назва', { exact: true }).fill(updatedName);
  await editor.getByLabel('Опис').fill('Updated by real browser E2E');

  // Conflict responses keep the draft intact; PATCH is only retried on submit.
  let rejectPatch = true;
  await page.route('**/backend/v1/exercises/' + id, (route) => {
    if (route.request().method() !== 'PATCH' || !rejectPatch) return route.continue();
    rejectPatch = false;
    return route.fulfill({ status: 409, contentType: 'application/json', body: '{}' });
  });
  const conflict = page.waitForResponse(
    (response) =>
      response.url().endsWith('/backend/v1/exercises/' + id) && response.status() === 409,
  );
  await editor.getByRole('button', { name: 'Зберегти зміни' }).click();
  expect((await conflict).status()).toBe(409);
  await expect(
    editor.getByText('Вправа вже змінилася. Оновіть дані й спробуйте ще раз.'),
  ).toBeVisible();
  await expect(editor.getByLabel('Назва', { exact: true })).toHaveValue(updatedName);
  await expect(editor.getByLabel('Опис')).toHaveValue('Updated by real browser E2E');

  await editor.getByRole('button', { name: 'Зберегти зміни' }).click();

  await expect(page.getByRole('heading', { name: updatedName })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: updatedName })).toBeVisible();

  expect(await readExercise(page, id)).toMatchObject({
    id,
    name: updatedName,
    description: 'Updated by real browser E2E',
    createdById: ownerId,
    visibility: 'PRIVATE',
    muscleGroups: [{ role: 'PRIMARY', muscleGroup: { slug: 'chest' } }],
    equipment: [{ equipment: { slug: 'barbell' } }],
  });

  // Query cache must reflect a successful edit, and filtering must use the real API.
  const versionedList = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === '/backend/v1/exercises' && url.searchParams.get('search') === updatedName
    );
  });
  await page.goto('/exercises');
  await page.getByLabel('Пошук за назвою').fill(updatedName);
  await expect(page.getByRole('article').filter({ hasText: updatedName })).toBeVisible();
  const listResponse = await versionedList;
  expect(listResponse.status()).toBe(200);
  const legacyList = await page.request.get(
    '/backend/exercises' + new URL(listResponse.url()).search,
  );
  expect(legacyList.status()).toBe(200);
  expect(await listResponse.json()).toEqual(await legacyList.json());
  await page.getByLabel('Пошук за назвою').fill('no-such-exercise-' + randomUUID());
  await expect(page.getByRole('article').filter({ hasText: updatedName })).toHaveCount(0);
  await expect(page.getByText('Вправ не знайдено')).toBeVisible();

  // Reuse this owner and exercise to avoid consuming a fourth registration
  // within the disposable API's shared rate-limit window.
  await page.goto('/exercises/' + id);
  await page.getByRole('button', { name: 'Архівувати', exact: true }).click();
  const confirmation = page.getByRole('group', { name: 'Підтвердження архівування' });
  await expect(confirmation).toBeVisible();

  const archivedResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith('/backend/v1/exercises/' + id) &&
      response.request().method() === 'DELETE',
  );
  await confirmation.getByRole('button', { name: 'Так, архівувати' }).click();
  expect((await archivedResponse).status()).toBe(200);
  await expect(page).toHaveURL(/\/exercises$/);
  expect((await page.request.get('/backend/exercises/' + id)).status()).toBe(404);

  await page.getByLabel('Пошук за назвою').fill(updatedName);
  await expect(page.getByRole('article').filter({ hasText: updatedName })).toHaveCount(0);
  await expect(page.getByText('Вправ не знайдено')).toBeVisible();
});

test('real API: another athlete and a guest cannot read or mutate private exercises', async ({
  page,
  browser,
}) => {
  const { id, name, ownerId } = await createPrivateExercise(page);

  const guest = await browser.newContext();
  const other = await browser.newContext();
  try {
    const guestPage = await guest.newPage();
    await guestPage.goto('/login');
    expect((await guestPage.request.get('/backend/exercises/' + id)).status()).toBe(404);

    const otherPage = await other.newPage();
    const otherId = await signInNewAthlete(otherPage);
    expect(otherId).not.toBe(ownerId);

    const hidden = await otherPage.request.get('/backend/v1/exercises/' + id);
    const missing = await otherPage.request.get('/backend/v1/exercises/' + randomUUID());
    expect(hidden.status()).toBe(404);
    expect(missing.status()).toBe(404);
    const { code, message } = await hidden.json();
    expect(await missing.json()).toMatchObject({ code, message });
    expect(message).toBe('Exercise not found');
    const list = await otherPage.request.get(
      '/backend/exercises?search=' + encodeURIComponent(name),
    );
    expect(list.status()).toBe(200);
    expect((await list.json()).data).toEqual([]);

    await otherPage.goto('/exercises/' + id);
    await expect(
      otherPage.getByRole('alert').filter({ hasText: 'Вправу не знайдено або немає доступу.' }),
    ).toBeVisible();
    await expect(otherPage.getByRole('button', { name: 'Редагувати' })).toHaveCount(0);

    // A foreign ID must be indistinguishable from a nonexistent ID for writes.
    const change = await otherPage.request.patch('/backend/exercises/' + id, {
      data: { name: 'Unauthorized edit' },
      headers: { origin: webOrigin },
    });
    expect(change.status()).toBe(404);
    const archive = await otherPage.request.delete('/backend/exercises/' + id, {
      headers: { origin: webOrigin },
    });
    expect(archive.status()).toBe(404);

    expect(await readExercise(page, id)).toMatchObject({
      id,
      name,
      createdById: ownerId,
      visibility: 'PRIVATE',
      isArchived: false,
    });
  } finally {
    await other.close();
    await guest.close();
  }
});
