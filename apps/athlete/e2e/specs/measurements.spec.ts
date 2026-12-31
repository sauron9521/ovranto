import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { mockVisualDashboardAnalytics } from '../support/mock-visual-dashboard-analytics';
import { expectNoAxeWcagViolations } from '../support/axe-wcag';

const url = '/profile/measurements';
const api = '**/backend/v1/body-measurements';
const timestamp = '2026-10-20T14:00:00.000Z';
const initial = {
  id: '00000000-0000-4000-8000-000000000031',
  measuredAt: timestamp,
  createdAt: timestamp,
  updatedAt: timestamp,
  weightKg: 80,
  bodyFatPct: 0,
  chestCm: null,
  armCm: null,
  waistCm: null,
  hipsCm: null,
  thighCm: null,
  notes: 'First reading',
};
async function login(page: Page, baseURL: string | undefined, locale = 'en') {
  const response = await page.request.post('/backend/v1/auth/login', {
    data: { email: 'athlete@example.test', password: 'TestPassword123!' },
  });
  expect(response.ok()).toBe(true);
  await page.context().addCookies([
    { name: 'gym-locale', value: locale, url: new URL('/', baseURL).href },
    {
      name: 'ovranto-theme',
      value: locale === 'uk' ? 'dark' : 'light',
      url: new URL('/', baseURL).href,
    },
  ]);
}
async function mockStats(page: Page) {
  await page.route(api + '/statistics?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const metric = params.get('metric');
    const range = params.get('range')!;
    const unit = metric === 'weightKg' ? 'kg' : metric === 'bodyFatPct' ? '%' : 'cm';
    const latest = { measuredAt: timestamp, value: metric === 'weightKg' ? 80 : 0 };
    return route.fulfill({
      json: {
        asOf: timestamp,
        range,
        unit,
        metric,
        latest,
        changes: { [range]: { delta: metric === 'weightKg' ? -0.5 : 0 } },
        series: [
          { measuredAt: '2026-10-17T15:00:00Z', value: metric === 'weightKg' ? 80.5 : 0 },
          latest,
        ],
      },
    });
  });
}
test('profile opens a responsive chart with UTC data and switches metric and range', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await login(page, baseURL);
  await mockStats(page);
  await page.route(api + '?*', (route) =>
    route.fulfill({
      json: { data: [initial], meta: { total: 1, totalPages: 1, skip: 0, take: 10 } },
    }),
  );
  await page.goto('/profile');
  await page.getByRole('link', { name: 'Body measurements' }).click();
  await expect(page.getByRole('img', { name: 'Weight over 90 days' })).toBeVisible();
  await expect(page.getByText('-0.5 kg')).toBeVisible();
  await page.getByRole('combobox', { name: 'Trend' }).selectOption('bodyFatPct');
  await page.getByRole('button', { name: '7 days', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Body fat over 7 days' })).toBeVisible();
  await expect(page.getByText('0 pp')).toBeVisible();
  await page.getByText('Daily values').click();
  await expect(page.locator('main details time')).toHaveCount(2);
  await expectNoAxeWcagViolations(page);
  await page.getByRole('button', { name: 'Add measurement' }).click();
  await expectNoAxeWcagViolations(page);
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('create with decimal comma, edit only the changed fields and explicitly confirm deletion', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL, 'uk');
  await mockStats(page);
  const entries: Record<string, unknown>[] = [];
  const writes: unknown[] = [];
  await page.route(api + '?*', (route) =>
    route.fulfill({
      json: {
        data: entries,
        meta: { total: entries.length, totalPages: entries.length, skip: 0, take: 10 },
      },
    }),
  );
  await page.route(api, (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    const entry = { ...initial, bodyFatPct: null, notes: null, ...body };
    entries.push(entry);
    return route.fulfill({ status: 201, json: entry });
  });
  await page.route(api + '/' + initial.id, (route) => {
    if (route.request().method() === 'DELETE') {
      entries.pop();
      writes.push('DELETE');
      return route.fulfill({ status: 204 });
    }
    const patch = route.request().postDataJSON();
    writes.push(patch);
    const entry = { ...entries[0], ...patch };
    entries[0] = entry;
    return route.fulfill({ json: entry });
  });
  await page.goto(url);
  await expect(page.getByText('Ще немає замірів.')).toBeVisible();
  await page.getByRole('button', { name: 'Додати замір' }).click();
  const save = page.getByRole('button', { name: 'Зберегти', exact: true });
  await save.click();
  await expect(page.getByText('Заповніть хоча б один показник.')).toBeVisible();
  await page.getByLabel('Вага (кг)').fill('81,25');
  await page.getByLabel('Талія (см)').fill('83');
  await save.click();
  await expect(page.getByRole('article')).toContainText('81,25 кг');
  expect(writes).toEqual([{ weightKg: 81.25, waistCm: 83, measuredAt: expect.any(String) }]);
  await page.getByRole('button', { name: /Редагувати/ }).click();
  await page.getByLabel('Талія (см)').clear();
  await page.getByLabel('Нотатки').fill('Ранок');
  await save.click();
  await expect(page.getByRole('article')).toContainText('Ранок');
  expect(writes[1]).toEqual({ waistCm: null, notes: 'Ранок' });
  await page.getByRole('button', { name: /Видалити/ }).click();
  await page.getByRole('button', { name: 'Скасувати' }).click();
  expect(writes).toHaveLength(2);
  await page.getByRole('button', { name: /Видалити/ }).click();
  await page.getByRole('button', { name: 'Так, видалити' }).click();
  await expect(page.getByText('Ще немає замірів.')).toBeVisible();
  expect(writes).toHaveLength(3);
  expect(writes[2]).toBe('DELETE');
});

test('a rejected write keeps input without leaking server text or automatically resubmitting', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL);
  await mockStats(page);
  await page.route(api + '?*', (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, totalPages: 0, skip: 0, take: 10 } } }),
  );
  let requests = 0;
  await page.route(api, (route) => {
    requests++;
    return route.fulfill({ status: 500, json: { message: 'private-message' } });
  });
  await page.goto(url);
  await page.getByRole('button', { name: 'Add measurement' }).click();
  await page.getByLabel('Weight (kg)').fill('79');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/Could not confirm the change/)).toBeVisible();
  await expect(page.getByLabel('Weight (kg)')).toHaveValue('79');
  await expect(page.getByText('private-message')).toHaveCount(0);
  expect(requests).toBe(1);
});

test('measurement history pages independently and hides private content on denial', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL);
  await mockStats(page);
  let deny = false;
  await page.route(api + '?*', (route) => {
    if (deny) return route.fulfill({ status: 403, json: { message: 'private-message' } });
    const second = new URL(route.request().url()).searchParams.get('page') === '2';
    return route.fulfill({
      json: {
        data: [{ ...initial, notes: second ? 'Older reading' : 'Recent reading' }],
        meta: { total: 11, totalPages: 2, skip: second ? 10 : 0, take: 10 },
      },
    });
  });
  await page.goto(url);
  await expect(page.getByText('Recent reading')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Older reading')).toBeVisible();
  deny = true;
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.getByText('You do not have access to these measurements.')).toBeVisible();
  await expect(page.locator('main article,main svg')).toHaveCount(0);
  await expect(page.getByText('private-message')).toHaveCount(0);
});

test('measurement history returns directly to the last valid page after another session changes it', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL);
  await mockStats(page);
  let total = 31;
  const reads: number[] = [];
  await page.route(api + '?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const current = Number(params.get('page'));
    const take = Number(params.get('limit'));
    const skip = (current - 1) * take;
    reads.push(current);
    const data = Array.from({ length: Math.max(0, Math.min(take, total - skip)) }, (_, i) => ({
      ...initial,
      id: '00000000-0000-4000-8000-' + String(skip + i + 1).padStart(12, '0'),
      notes: 'Reading ' + (skip + i + 1),
    }));
    return route.fulfill({
      json: { data, meta: { total, totalPages: Math.ceil(total / take), skip, take } },
    });
  });
  await page.goto(url);
  const nav = page.getByRole('navigation', { name: 'History pages' });
  for (let next = 2; next <= 3; next++) {
    await nav.getByRole('button', { name: 'Next' }).click();
    await expect(nav.getByText(next + ' / 4')).toBeVisible();
  }
  total = 1;
  await nav.getByRole('button', { name: 'Next' }).click();
  await expect(
    page.getByText('No measurements on this page. Return to an earlier page.'),
  ).toBeVisible();
  await expect(page.getByText('No measurements yet.')).toHaveCount(0);
  await expect(nav.getByText('4 / 1')).toHaveCount(0);
  await expect(nav.getByRole('button', { name: 'Next' })).toBeDisabled();
  await nav.getByRole('button', { name: 'Previous' }).click();
  await expect(page.getByText('Reading 1', { exact: true })).toBeVisible();
  await expect(nav).toHaveCount(0);
  expect(reads.at(-1)).toBe(1);
});

test('downloads both formats from the full journal, independent of the page and trend', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL, 'uk');
  await mockStats(page);
  const entries = Array.from({ length: 101 }, (_, index) => ({
    ...initial,
    id: '00000000-0000-4000-8000-' + String(101 - index).padStart(12, '0'),
    measuredAt: new Date(Date.parse(timestamp) - index * 86400000).toISOString(),
    notes: index === 100 ? '=приклад, "текст"\nрядок' : null,
  }));
  const pages: number[] = [];
  await page.route(api + '?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const take = Number(params.get('limit'));
    const current = Number(params.get('page'));
    const skip = (current - 1) * take;
    if (take === 100) pages.push(current);
    return route.fulfill({
      json: {
        data: entries.slice(skip, skip + take),
        meta: { take, skip, total: entries.length, totalPages: Math.ceil(entries.length / take) },
      },
    });
  });
  await page.goto(url);
  await page.getByRole('button', { name: 'Далі', exact: true }).click();
  await expect(page.getByText('2 / 11')).toBeVisible();
  for (const format of ['JSON', 'CSV']) {
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Завантажити ' + format }).click();
    const file = await waiting;
    expect(file.suggestedFilename()).toMatch(
      /^ovranto-measurements-\d{4}-\d{2}-\d{2}\.(json|csv)$/,
    );
    const text = await readFile(await file.path(), 'utf8');
    if (format === 'JSON') expect(JSON.parse(text)).toEqual(entries);
    else {
      expect(text.startsWith('\uFEFFid,measuredAt,weightKg,bodyFatPct,')).toBe(true);
      expect(text).toContain('"\'=приклад, ""текст""\nрядок"');
      expect(text.split('\r\n')).toHaveLength(103);
      expect(text).toContain(',80,0,,,,,,');
    }
    await expect(page.getByText('2 / 11')).toBeVisible();
  }
  expect(pages).toEqual([1, 2, 1, 2]);
});

test('export can be cancelled and stops on access loss without downloading a file', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL);
  await mockStats(page);
  let downloads = 0;
  page.on('download', () => downloads++);
  let denied = false;
  let resume!: () => void;
  const hold = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route(api + '?*', async (route) => {
    const take = Number(new URL(route.request().url()).searchParams.get('limit'));
    if (take === 100) {
      if (denied) return route.fulfill({ status: 403, json: { message: 'private-message' } });
      await hold;
    }
    return route.fulfill({
      json: { data: [initial], meta: { take, skip: 0, total: 1, totalPages: 1 } },
    });
  });
  await page.goto(url);
  const request = page.waitForRequest((r) => r.url().includes('limit=100'));
  await page.getByRole('button', { name: 'Download JSON' }).click();
  await request;
  await expect(page.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel' }).click();
  denied = true;
  resume();
  await page.getByRole('button', { name: 'Download CSV' }).click();
  await expect(page.getByText('You do not have access to these measurements.')).toBeVisible();
  await expect(page.locator('main article,main svg')).toHaveCount(0);
  await expect(page.getByText('private-message')).toHaveCount(0);
  expect(downloads).toBe(0);
});

test('dashboard shows the 30-day trend and three recent readings without notes', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL);
  await page.setViewportSize({ width: 320, height: 800 });
  await mockVisualDashboardAnalytics(page);
  await mockStats(page);
  const entries = [
    {
      ...initial,
      id: '00000000-0000-4000-8000-000000000033',
      measuredAt: '2026-10-20T17:00:00Z',
      weightKg: null,
      waistCm: 81.25,
    },
    initial,
    {
      ...initial,
      id: '00000000-0000-4000-8000-000000000030',
      measuredAt: '2026-10-17T15:00:00Z',
      weightKg: 80.5,
    },
  ];
  await page.route(api + '?*', (route) => {
    const take = Number(new URL(route.request().url()).searchParams.get('limit'));
    return route.fulfill({
      json: { data: entries, meta: { total: 3, skip: 0, take, totalPages: 1 } },
    });
  });
  await page.goto('/dashboard');
  const summary = page.getByRole('region', { name: 'Body measurements' });
  await expect(summary.getByRole('img', { name: 'Weight over 30 days' })).toBeVisible();
  await expect(summary.getByText('-0.5 kg')).toBeVisible();
  await expect(summary.locator('ol li')).toHaveCount(3);
  await expect(summary.getByText('81.25 cm')).toBeVisible();
  await expect(summary.getByText('0 %').first()).toBeVisible();
  await expect(summary.getByText('First reading')).toHaveCount(0);
  expect(await summary.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expectNoAxeWcagViolations(page);
  const link = summary.getByRole('link', { name: 'Open measurement journal' });
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/profile\/measurements$/);
  await expect(page.getByText('First reading').first()).toBeVisible();
});

test('empty dashboard journal in Ukrainian never substitutes the profile weight', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL, 'uk');
  await mockVisualDashboardAnalytics(page);
  await page.goto('/dashboard');
  const summary = page.getByRole('region', { name: 'Заміри тіла' });
  await expect(summary.getByText('Ще немає замірів.')).toBeVisible();
  await expect(summary.getByRole('img')).toHaveCount(0);
  await expect(summary.getByRole('link', { name: 'Відкрити журнал замірів' })).toBeVisible();
});

test('dashboard retries a rate limited summary and hides both panels if access is denied', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL);
  await mockVisualDashboardAnalytics(page);
  await mockStats(page);
  let status = 429;
  await page.route(api + '?*', (route) =>
    route.fulfill({ status, json: { message: 'private-message' } }),
  );
  await page.goto('/dashboard');
  const summary = page.getByRole('region', { name: 'Body measurements' });
  await expect(summary.getByRole('alert')).toContainText('Too many requests');
  await expect(summary.getByRole('img')).toHaveCount(0);
  status = 403;
  await summary.getByRole('button', { name: 'Retry loading measurements' }).click();
  await expect(summary).toHaveCount(0);
  await expect(page.getByText('private-message')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Quick access' })).toBeVisible();
});

test('trainer dashboard makes no measurement requests', async ({ page }) => {
  const response = await page.request.post('/backend/v1/auth/login', {
    data: { email: 'trainer@example.test', password: 'TestPassword123!' },
  });
  expect(response.ok()).toBe(true);
  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/body-measurements')) calls.push(r.url());
  });
  await page.goto('/dashboard');
  await expect(page.locator('#dashboard-shortcuts')).toBeVisible();
  await expect(page.locator('#dashboard-measurements')).toHaveCount(0);
  expect(calls).toEqual([]);
});

test('dashboard shows circumference readings even when no weight has been logged', async ({
  page,
  baseURL,
}) => {
  await login(page, baseURL, 'uk');
  await mockVisualDashboardAnalytics(page);
  await page.route(api + '?*', (route) =>
    route.fulfill({
      json: {
        data: [{ ...initial, weightKg: null, bodyFatPct: null, waistCm: 82.25 }],
        meta: { total: 1, take: 3, skip: 0, totalPages: 1 },
      },
    }),
  );
  await page.goto('/dashboard');
  const summary = page.getByRole('region', { name: 'Заміри тіла' });
  await expect(summary.getByText('Вагу ще не записано.')).toBeVisible();
  await expect(summary.getByText('82,25 см')).toBeVisible();
  await expect(summary.getByRole('img')).toHaveCount(0);
});
