import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { getMessages } from '@ovranto/i18n';
import { NextIntlClientProvider } from 'next-intl';

const { headersMock, cookiesMock, sessionMock, healthMock, metricsMock, localeState } = vi.hoisted(
  () => ({
    headersMock: vi.fn(),
    cookiesMock: vi.fn(),
    sessionMock: vi.fn(),
    healthMock: vi.fn(),
    metricsMock: vi.fn(),
    localeState: { current: 'uk' as 'uk' | 'en' },
  }),
);

vi.mock('@/features/notifications/bell', () => ({
  AdminNotificationBell: () => null,
}));
vi.mock('next/headers', () => ({ headers: headersMock, cookies: cookiesMock }));
vi.mock('@/shared/ui/locale-switcher', () => ({ LocaleSwitcher: () => null }));
vi.mock('@/shared/ui/theme-switcher', () => ({ ThemeSwitcher: () => null }));
vi.mock('@/shared/api/admin-session', () => ({ readAdminSession: sessionMock }));
vi.mock('@/shared/api/admin-health', () => ({ readAdminHealth: healthMock }));
vi.mock('@/shared/api/admin-dashboard-metrics', () => ({ readAdminDashboardMetrics: metricsMock }));

// Test the server component in happy-dom without replacing production next-intl behavior.
vi.mock('next-intl/server', async () => {
  const { getMessages } = await import('@ovranto/i18n');
  return {
    getLocale: async () => localeState.current,
    getTranslations: async (namespace: 'admin' | 'common') => (key: string) =>
      (getMessages(localeState.current)[namespace] as Record<string, unknown>)[key],
  };
});

import AdminHomePage, { dynamic } from '../../src/app/page';

beforeEach(() => {
  vi.resetAllMocks();
  healthMock.mockResolvedValue('healthy');
  metricsMock.mockResolvedValue({ kind: 'forbidden' });
  localeState.current = 'uk';
  cookiesMock.mockResolvedValue({ get: () => undefined });
  headersMock.mockResolvedValue({
    get: (name: string) => (name === 'cookie' ? 'sid=browser-session' : null),
  });
});

afterEach(cleanup);

async function renderAdminPage(retry?: string) {
  // Next renders this async server component after reading the HTTP request headers.
  const locale = localeState.current;
  return render(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale)}>
      {await AdminHomePage({ searchParams: Promise.resolve({ retry }) })}
    </NextIntlClientProvider>,
  );
}

describe('AdminHomePage server-side access control', () => {
  test.each([
    ['unauthenticated', 'Для доступу потрібна окрема адміністративна сесія.'],
    ['forbidden', 'У вас немає адміністративного доступу.'],
    ['unavailable', 'Неможливо перевірити права. Спробуйте пізніше.'],
  ] as const)('denies %s without rendering the protected console', async (kind, message) => {
    sessionMock.mockResolvedValue({ kind });
    await renderAdminPage();

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Адмін-панель недоступна');
    expect(alert.textContent).toContain(message);
    expect(screen.queryByRole('heading', { name: 'Адміністративна консоль' })).toBeNull();
    expect(sessionMock).toHaveBeenCalledExactlyOnceWith('sid=browser-session');
    expect(healthMock).not.toHaveBeenCalled();
    expect(metricsMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Вийти' })).toBeNull();
    const signIn = screen.queryByRole('link', { name: 'Увійти' });
    expect(signIn?.getAttribute('href')).toBe(kind === 'unauthenticated' ? '/sign-in' : undefined);
    expect(Boolean(screen.queryByRole('button', { name: 'Повторити' }))).toBe(
      kind === 'unavailable',
    );
  });

  test.each(['uk', 'en'] as const)(
    'offers a fresh session verification in %s and recovers without exposing protected data',
    async (locale) => {
      localeState.current = locale;
      sessionMock.mockResolvedValueOnce({ kind: 'unavailable' });
      sessionMock.mockResolvedValueOnce({ kind: 'unavailable' });
      sessionMock.mockResolvedValueOnce({ kind: 'admin', id: 'admin-123' });
      const label = getMessages(locale).common.retry;

      for (const [attempt, next] of [
        [undefined, '1'],
        ['1', '0'],
      ] as const) {
        const view = await renderAdminPage(attempt);
        const heading = screen.getByRole('heading', { level: 1 });
        expect(heading.id).toBe('admin-overview-title');
        expect(heading.tabIndex).toBe(-1);
        const form = screen.getByRole('button', { name: label }).closest('form');
        expect(form?.getAttribute('action')).toBe('/#admin-overview-title');
        expect(form?.method).toBe('get');
        expect(form?.querySelector('input[name="retry"]')?.getAttribute('value')).toBe(next);
        expect(screen.queryByRole('navigation')).toBeNull();
        expect(healthMock).not.toHaveBeenCalled();
        view.unmount();
      }

      await renderAdminPage('0');
      expect(screen.getByRole('heading', { level: 1 }).id).toBe('admin-overview-title');
      expect(screen.getByRole('heading', { level: 1 }).tabIndex).toBe(-1);
      expect(screen.queryByRole('button', { name: label })).toBeNull();
      expect(sessionMock).toHaveBeenCalledTimes(3);
      expect(healthMock).toHaveBeenCalledOnce();
    },
  );

  test('shows the protected console only after server verification of an admin session', async () => {
    sessionMock.mockResolvedValue({ kind: 'admin', id: 'admin-123' });
    await renderAdminPage();

    expect(screen.getByRole('heading', { level: 1, name: 'Адміністративна консоль' })).toBeTruthy();
    expect(screen.getByText('Доступ підтверджено NestJS API.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Вийти' })).toBeTruthy();
    expect(screen.getAllByText('OVRANTO')).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/PostgreSQL та обмеження запитів/)).toBeTruthy();
    expect(healthMock).toHaveBeenCalledOnce();
    expect(sessionMock).toHaveBeenCalledExactlyOnceWith('sid=browser-session');
  });

  test('shows read-only navigation without fake privileged routes', async () => {
    sessionMock.mockResolvedValue({ kind: 'admin', id: 'admin-123' });
    const { container } = await renderAdminPage();

    expect(screen.getAllByRole('navigation')).toHaveLength(2);
    expect(screen.getAllByText('Користувачі').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('a[href="/"]')).toHaveLength(2);
    expect(container.querySelectorAll('a[href="/users"]')).toHaveLength(3);
    expect(container.querySelectorAll('[aria-disabled="true"]').length).toBeGreaterThan(0);
  });

  test.each([
    ['degraded', 'API повідомив, що він не готовий'],
    ['unknown', 'Готовність API невідома'],
  ])('shows readiness %s with a fresh check time and a retry action', async (status, message) => {
    sessionMock.mockResolvedValue({ kind: 'admin', id: 'admin-123' });
    healthMock.mockResolvedValue(status);
    const { container } = await renderAdminPage();

    expect(screen.getByRole('status').textContent).toContain(message);
    expect(container.querySelector('time')?.dateTime).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(
      screen
        .getByRole('button', { name: 'Перевірити готовність API повторно' })
        .closest('form')
        ?.getAttribute('action'),
    ).toBe('/#admin-readiness-heading');
    expect(screen.getByText(/не гарантує безперервну доступність/)).toBeTruthy();
    expect(healthMock).toHaveBeenCalledOnce();
  });

  test('does not query readiness for denied sessions even with an authenticated cookie', async () => {
    sessionMock.mockResolvedValue({ kind: 'forbidden' });
    await renderAdminPage();

    expect(healthMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  test('keeps the server session ID and cookie out of HTML', async () => {
    sessionMock.mockResolvedValue({ kind: 'admin', id: 'secret-admin-id' });
    const { container } = await renderAdminPage();

    expect(container.textContent).not.toContain('secret-admin-id');
    expect(container.textContent).not.toContain('sid=browser-session');
  });

  test('provides an empty cookie when no cookie header was sent', async () => {
    headersMock.mockResolvedValue({ get: () => null });
    sessionMock.mockResolvedValue({ kind: 'unauthenticated' });
    await renderAdminPage();

    expect(sessionMock).toHaveBeenCalledExactlyOnceWith('');
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  test('does not trust an incoming session cookie without admin privileges', async () => {
    headersMock.mockResolvedValue({ get: () => 'sid=spoofed-admin' });
    sessionMock.mockResolvedValue({ kind: 'forbidden' });
    await renderAdminPage();

    expect(sessionMock).toHaveBeenCalledExactlyOnceWith('sid=spoofed-admin');
    expect(screen.getByText('У вас немає адміністративного доступу.')).toBeTruthy();
    expect(screen.queryByText('Доступ підтверджено NestJS API.')).toBeNull();
  });

  test.each(['uk', 'en'] as const)(
    'renders localized aggregates and refreshes in %s',
    async (locale) => {
      localeState.current = locale;
      sessionMock.mockResolvedValue({ kind: 'admin', id: 'admin-123' });
      const data = {
        window: { from: '2026-10-01T00:00:00.000Z', toExclusive: '2026-10-31T00:00:00.000Z' },
        registrations: { total: 0, active: 0, suspended: 0 },
        workouts: {
          created: { total: 5, planned: 0, inProgress: 1, completed: 2, cancelled: 2 },
          completedDuringWindow: 6,
        },
        workoutParticipants: { last24Hours: 1, last7Days: 2, last30Days: 3 },
      };
      metricsMock.mockResolvedValue({ kind: 'ready', data });
      const view = await renderAdminPage();
      const copy = getMessages(locale).admin;
      const region = within(screen.getByRole('region', { name: copy.metricsTitle }));
      expect(region.getByText(copy.metricsRegistrations).nextElementSibling?.textContent).toBe('0');
      expect(region.getByText(copy.metricsCompleted).nextElementSibling?.textContent).toBe('6');
      expect(region.getByText(copy.metricsParticipants30d).nextElementSibling?.textContent).toBe(
        '3',
      );
      expect(
        region.getByRole('button', { name: copy.metricsRefresh }).closest('form')?.method,
      ).toBe('get');
      expect(metricsMock).toHaveBeenCalledExactlyOnceWith('sid=browser-session');
      view.unmount();
      metricsMock.mockResolvedValue({
        kind: 'ready',
        data: { ...data, registrations: { total: 1, active: 1, suspended: 0 } },
      });
      await renderAdminPage('1');
      expect(screen.getByText(copy.metricsRegistrations).nextElementSibling?.textContent).toBe('1');
      expect(sessionMock).toHaveBeenCalledTimes(2);
      expect(metricsMock).toHaveBeenCalledTimes(2);
    },
  );

  test.each(['forbidden', 'unavailable'] as const)(
    'handles a metrics %s response after session verification',
    async (kind) => {
      sessionMock.mockResolvedValue({ kind: 'admin', id: 'admin-123' });
      metricsMock.mockResolvedValue({ kind });
      const copy = getMessages('uk').admin;
      await renderAdminPage();
      expect(screen.queryByText(copy.metricsRegistrations)).toBeNull();
      expect(
        screen.getByText(kind === 'forbidden' ? copy.metricsForbidden : copy.metricsUnavailable),
      ).toBeTruthy();
      expect(Boolean(screen.queryByRole('button', { name: copy.metricsRefresh }))).toBe(
        kind === 'unavailable',
      );
      expect(sessionMock).toHaveBeenCalledOnce();
    },
  );

  test.each(['uk', 'en'] as const)(
    'shows no metrics when their endpoint rejects a still-valid console session (%s)',
    async (locale) => {
      localeState.current = locale;
      sessionMock.mockResolvedValue({ kind: 'admin', id: 'admin-123' });
      metricsMock.mockResolvedValue({ kind: 'unauthenticated' });
      const copy = getMessages(locale).admin;
      await renderAdminPage();
      expect(sessionMock).toHaveBeenCalledTimes(2);
      expect(metricsMock).toHaveBeenCalledOnce();
      expect(screen.getByRole('heading', { name: copy.title })).toBeTruthy();
      expect(screen.getByText(copy.metricsSessionRejected)).toBeTruthy();
      expect(screen.queryByText(copy.metricsRegistrations)).toBeNull();
    },
  );

  test.each([
    { kind: 'unauthenticated' },
    { kind: 'forbidden' },
    { kind: 'unavailable' },
    { kind: 'admin', id: 'different-admin' },
  ])('denies the console if session revalidation is unsuccessful (%j)', async (result) => {
    sessionMock.mockResolvedValueOnce({ kind: 'admin', id: 'admin-123' });
    sessionMock.mockResolvedValueOnce(result);
    metricsMock.mockResolvedValue({ kind: 'unauthenticated' });
    const copy = getMessages('uk').admin;
    await renderAdminPage();
    expect(sessionMock).toHaveBeenCalledTimes(2);
    expect(metricsMock).toHaveBeenCalledOnce();
    expect(screen.getByRole('heading', { name: copy.unavailableTitle })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: copy.title })).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByText(copy.metricsRegistrations)).toBeNull();
    expect(healthMock).not.toHaveBeenCalled();
  });

  test('uses English messages without changing an authenticated admin session', async () => {
    localeState.current = 'en';
    sessionMock.mockResolvedValue({ kind: 'admin', id: 'admin-123' });
    await renderAdminPage();

    expect(screen.getByRole('heading', { name: 'Administration console' })).toBeTruthy();
    expect(screen.getByText('Access confirmed by the NestJS API.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('PostgreSQL and rate limiting');
    expect(healthMock).toHaveBeenCalledOnce();
    expect(sessionMock).toHaveBeenCalledExactlyOnceWith('sid=browser-session');
  });

  test('keeps forbidden sessions denied when English is selected', async () => {
    localeState.current = 'en';
    sessionMock.mockResolvedValue({ kind: 'forbidden' });
    await renderAdminPage();

    expect(screen.getByRole('alert').textContent).toContain(
      'You do not have administrator access.',
    );
    expect(screen.queryByRole('heading', { name: 'Administration console' })).toBeNull();
    expect(sessionMock).toHaveBeenCalledExactlyOnceWith('sid=browser-session');
  });

  test('requires dynamic server rendering rather than caching a privileged response', () => {
    expect(dynamic).toBe('force-dynamic');
  });
});
