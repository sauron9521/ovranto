import { cleanup, render, screen } from '@testing-library/react';
import { getMessages } from '@ovranto/i18n';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const { headersMock, sessionMock, queueMock, locale } = vi.hoisted(() => ({
  headersMock: vi.fn(),
  sessionMock: vi.fn(),
  queueMock: vi.fn(),
  locale: { value: 'en' as 'en' | 'uk' },
}));

vi.mock('next/headers', () => ({ headers: headersMock }));
vi.mock('@/shared/api/admin-session', () => ({ readAdminSession: sessionMock }));
vi.mock('@/shared/api/admin-trainer-review', () => ({ readAdminTrainerReviewQueue: queueMock }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { getMessages } = await import('@ovranto/i18n');
  return {
    getLocale: async () => locale.value,
    getTranslations: async (namespace: 'admin.trainerReview' | 'common') =>
      createTranslator({
        locale: locale.value,
        messages: getMessages(locale.value),
        namespace,
      }),
  };
});

import AdminTrainerApplicationsPage, {
  dynamic,
  revalidate,
} from '../../src/app/trainer-applications/page';

const cookie = '__Host-admin-sid=private';
const application = {
  id: '00000000-0000-4000-8000-000000000097',
  userId: '00000000-0000-4000-8000-000000000098',
  createdAt: '2026-12-06T12:00:00.000Z',
  applicantNote: 'Private applicant note',
};

async function renderPage() {
  const page = await AdminTrainerApplicationsPage();
  return render(
    <NextIntlClientProvider
      locale={locale.value}
      messages={getMessages(locale.value)}
      timeZone="UTC"
    >
      {page}
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  locale.value = 'en';
  headersMock.mockResolvedValue({ get: (name: string) => (name === 'cookie' ? cookie : null) });
});
afterEach(cleanup);

describe('Admin trainer applications read-only page', () => {
  test.each(['unauthenticated', 'forbidden', 'unavailable'] as const)(
    'does not load protected rows for session %s',
    async (kind) => {
      sessionMock.mockResolvedValue({ kind });
      const { container } = await renderPage();
      expect(sessionMock).toHaveBeenCalledExactlyOnceWith(cookie);
      expect(queueMock).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(
        screen
          .queryByRole('button', { name: 'Try again' })
          ?.closest('form')
          ?.getAttribute('action'),
      ).toBe(kind === 'unavailable' ? '/trainer-applications#queue-title' : undefined);
      expect(screen.queryByRole('list')).toBeNull();
      expect(screen.queryByText(/Pending applications:/)).toBeNull();
      expect(screen.queryByRole('link', { name: 'Sign in' })?.getAttribute('href')).toBe(
        kind === 'unauthenticated' ? '/sign-in' : undefined,
      );
      expect(container.textContent).not.toContain(cookie);
    },
  );

  test.each(['unauthenticated', 'forbidden', 'unavailable'] as const)(
    'fails closed when the queue API returns %s after session verification',
    async (kind) => {
      sessionMock.mockResolvedValue({ kind: 'admin', id: 'operator' });
      queueMock.mockResolvedValue({ kind });
      await renderPage();
      expect(queueMock).toHaveBeenCalledExactlyOnceWith(cookie);
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(
        screen
          .queryByRole('button', { name: 'Try again' })
          ?.closest('form')
          ?.getAttribute('action'),
      ).toBe(kind === 'unavailable' ? '/trainer-applications#queue-title' : undefined);
      expect(screen.queryByRole('list')).toBeNull();
      expect(screen.queryByText(/Pending applications:/)).toBeNull();
      expect(screen.queryByRole('link', { name: 'Sign in' })?.getAttribute('href')).toBe(
        kind === 'unauthenticated' ? '/sign-in' : undefined,
      );
    },
  );

  test('renders an authorized empty queue without suggesting a pending action', async () => {
    sessionMock.mockResolvedValue({ kind: 'admin', id: 'operator' });
    queueMock.mockResolvedValue({ kind: 'ready', atLimit: false, applications: [] });
    await renderPage();
    expect(screen.getByText('Pending applications: 0')).toBeTruthy();
    expect(screen.getByText('There are no trainer applications awaiting review.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  test('shows an accurate lower bound, localized note and read-only rows at the limit', async () => {
    locale.value = 'uk';
    sessionMock.mockResolvedValue({ kind: 'admin', id: 'operator' });
    queueMock.mockResolvedValue({
      kind: 'ready',
      atLimit: true,
      applications: Array.from({ length: 50 }, (_, index) => ({
        ...application,
        id: String(index),
        applicantNote: index === 0 ? application.applicantNote : null,
      })),
    });
    const { container } = await renderPage();
    expect(screen.getByRole('heading', { name: 'Заявки тренерів' })).toBeTruthy();
    expect(screen.getByText(/щонайменше 50/)).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(50);
    expect(screen.getByText(application.applicantNote)).toBeTruthy();
    expect(screen.getAllByText('Заявник не залишив примітки.')).toHaveLength(49);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'До огляду' }).getAttribute('href')).toBe('/');
    expect(container.textContent).not.toContain(cookie);
    expect(dynamic).toBe('force-dynamic');
    expect(revalidate).toBe(0);
  });
});
