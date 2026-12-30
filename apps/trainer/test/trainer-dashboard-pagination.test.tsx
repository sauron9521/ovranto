// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import TrainerWorkspacePage from '../src/app/workspace/page';
import { loadTrainerClients } from '../src/shared/api/trainer-clients';
import { getTrainerCopy } from '../src/shared/i18n/copy';

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ cookie: '__Host-sid=opaque' }),
}));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en' }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/features/auth/sign-out', () => ({ TrainerSignOutButton: () => null }));
vi.mock('@/shared/api/server-capability', () => ({
  verifyTrainerAccess: async () => ({ kind: 'allowed' }),
}));
vi.mock('@/shared/api/trainer-clients', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/shared/api/trainer-clients')>()),
  loadTrainerClients: vi.fn(),
}));
vi.mock('@/shared/api/trainer-overview', () => ({
  loadTrainerOverview: async () => ({ kind: 'unavailable' }),
}));
vi.mock('@/shared/api/trainer-programs', () => ({
  loadTrainerRecentPrograms: async () => ({ kind: 'ready', programs: [], total: 0 }),
}));

const t = getTrainerCopy('en');

async function renderPage(page: number, total: number, totalPages: number) {
  vi.mocked(loadTrainerClients).mockResolvedValue({
    kind: 'ready',
    trainerId: '123e4567-e89b-42d3-a456-426614174001',
    clients: Array.from({ length: Math.max(0, Math.min(8, total - (page - 1) * 8)) }, (_, i) => ({
      id: `relation-${i}`,
      athleteId: `athlete-${i}`,
      email: `client-${i}@example.test`,
    })),
    page,
    total,
    totalPages,
  });
  render(
    await TrainerWorkspacePage({ searchParams: Promise.resolve({ clientsPage: String(page) }) }),
  );
}

describe('Trainer dashboard client pagination', () => {
  afterEach(cleanup);

  it.each([
    { page: 10_000, total: 9, totalPages: 2, destination: 2 },
    { page: 5, total: 1, totalPages: 1, destination: 1 },
    { page: 5, total: 0, totalPages: 0, destination: 1 },
  ])(
    'recovers stale page $page with $total clients',
    async ({ page, total, totalPages, destination }) => {
      await renderPage(page, total, totalPages);
      expect(screen.getByText(total ? t.clientsPageEmpty : t.clientsEmpty)).toBeTruthy();
      const nav = within(screen.getByRole('navigation', { name: t.clientsPagination }));
      expect(nav.getByRole('link', { name: t.previousPage }).getAttribute('href')).toBe(
        `/workspace?clientsPage=${destination}`,
      );
      expect(nav.queryByRole('link', { name: t.nextPage })).toBeNull();
      expect(nav.getByText(`${t.pageLabel} ${page}`)).toBeTruthy();
      expect(loadTrainerClients).toHaveBeenCalledTimes(1);
      expect(loadTrainerClients).toHaveBeenCalledWith(
        '__Host-sid=opaque',
        page,
        undefined,
        fetch,
        undefined,
      );
    },
  );

  it('keeps both navigation directions on a regular intermediate page', async () => {
    await renderPage(2, 24, 3);
    const nav = within(screen.getByRole('navigation', { name: t.clientsPagination }));
    expect(nav.getByRole('link', { name: t.previousPage }).getAttribute('href')).toBe(
      '/workspace?clientsPage=1',
    );
    expect(nav.getByRole('link', { name: t.nextPage }).getAttribute('href')).toBe(
      '/workspace?clientsPage=3',
    );
    expect(nav.getByText(`${t.pageLabel} 2 / 3`)).toBeTruthy();
  });

  it('does not navigate beyond the supported 10,000th page even when the API reports more', async () => {
    await renderPage(10_000, 80_001, 10_001);
    const nav = within(screen.getByRole('navigation', { name: t.clientsPagination }));
    expect(nav.getByRole('link', { name: t.previousPage }).getAttribute('href')).toBe(
      '/workspace?clientsPage=9999',
    );
    expect(nav.queryByRole('link', { name: t.nextPage })).toBeNull();
    expect(nav.getByText(`${t.pageLabel} 10000 / 10000`)).toBeTruthy();
  });

  it('does not show pagination for a genuinely empty first page', async () => {
    await renderPage(1, 0, 0);
    expect(screen.getByText(t.clientsEmpty)).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: t.clientsPagination })).toBeNull();
  });

  it('does not expose private pagination after a denied list read', async () => {
    vi.mocked(loadTrainerClients).mockResolvedValue({ kind: 'forbidden' });
    render(await TrainerWorkspacePage({ searchParams: Promise.resolve({ clientsPage: '5' }) }));
    expect(screen.getByText(t.trainerAccessDenied)).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: t.clientsPagination })).toBeNull();
  });
});
