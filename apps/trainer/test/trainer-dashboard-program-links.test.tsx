// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import TrainerWorkspacePage from '../src/app/workspace/page';
import { verifyTrainerAccess } from '../src/shared/api/server-capability';
import { loadTrainerRecentPrograms } from '../src/shared/api/trainer-programs';
import { loadTrainerClients } from '../src/shared/api/trainer-clients';
import { getTrainerCopy } from '../src/shared/i18n/copy';

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ cookie: '__Host-sid=opaque' }),
}));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en' }));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    prefetch,
  }: {
    href: string;
    children: ReactNode;
    prefetch?: boolean;
  }) => (
    <a href={href} data-prefetch={String(prefetch)}>
      {children}
    </a>
  ),
}));
vi.mock('@/features/auth/sign-out', () => ({ TrainerSignOutButton: () => null }));
vi.mock('@/shared/api/server-capability', () => ({ verifyTrainerAccess: vi.fn() }));
vi.mock('@/shared/api/trainer-clients', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/shared/api/trainer-clients')>()),
  loadTrainerClients: vi.fn(),
}));
vi.mock('@/shared/api/trainer-overview', () => ({
  loadTrainerOverview: async () => ({ kind: 'unavailable' }),
}));
vi.mock('@/shared/api/trainer-programs', () => ({ loadTrainerRecentPrograms: vi.fn() }));

const t = getTrainerCopy('en');
const programs = [
  {
    id: '123e4567-e89b-42d3-a456-426614174001',
    title: 'Draft plan',
    status: 'DRAFT',
    updatedAt: null,
  },
  {
    id: '123e4567-e89b-42d3-a456-426614174002',
    title: 'Published plan',
    status: 'PUBLISHED',
    updatedAt: null,
  },
  {
    id: '123e4567-e89b-42d3-a456-426614174003',
    title: 'Archived plan',
    status: 'ARCHIVED',
    updatedAt: null,
  },
] as const;

async function renderPage() {
  render(await TrainerWorkspacePage({ searchParams: Promise.resolve({}) }));
}

describe('Trainer dashboard recent program navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyTrainerAccess).mockResolvedValue({ kind: 'allowed' } as Awaited<
      ReturnType<typeof verifyTrainerAccess>
    >);
    vi.mocked(loadTrainerClients).mockResolvedValue({
      kind: 'ready',
      trainerId: '123e4567-e89b-42d3-a456-426614174001',
      clients: [],
      page: 1,
      total: 0,
      totalPages: 0,
    });
    vi.mocked(loadTrainerRecentPrograms).mockResolvedValue({
      kind: 'ready',
      programs: [...programs],
      total: 3,
    });
  });
  afterEach(cleanup);

  it('forwards the same fresh capability identity to both independent dashboard lists', async () => {
    const accountId = '123e4567-e89b-42d3-a456-426614174001';
    vi.mocked(verifyTrainerAccess).mockResolvedValue({ kind: 'allowed', accountId });
    await renderPage();
    expect(loadTrainerClients).toHaveBeenCalledExactlyOnceWith(
      '__Host-sid=opaque',
      1,
      undefined,
      fetch,
      accountId,
    );
    expect(loadTrainerRecentPrograms).toHaveBeenCalledExactlyOnceWith(
      '__Host-sid=opaque',
      undefined,
      fetch,
      accountId,
    );
  });

  it('links each status to the existing protected detail without prefetch', async () => {
    await renderPage();
    const list = within(screen.getByRole('list', { name: t.recentProgramsHeading }));
    for (const program of programs) {
      const link = list.getByRole('link', { name: program.title });
      expect(link.getAttribute('href')).toBe('/workspace/programs/' + program.id);
      expect(link.getAttribute('data-prefetch')).toBe('false');
    }
    expect(list.getByText(t.programStatusDraft)).toBeTruthy();
    expect(list.getByText(t.programStatusPublished)).toBeTruthy();
    expect(list.getByText(t.programStatusArchived)).toBeTruthy();
    expect(loadTrainerRecentPrograms).toHaveBeenCalledTimes(1);
  });

  it('keeps library navigation and the empty state when no programs exist', async () => {
    vi.mocked(loadTrainerRecentPrograms).mockResolvedValue({
      kind: 'ready',
      programs: [],
      total: 0,
    });
    await renderPage();
    expect(screen.getByText(t.programsEmpty)).toBeTruthy();
    expect(screen.getByRole('link', { name: t.programLibraryOpen }).getAttribute('href')).toBe(
      '/workspace/programs',
    );
    expect(screen.queryByRole('list', { name: t.recentProgramsHeading })).toBeNull();
  });

  it('does not render program links after a failed program read', async () => {
    vi.mocked(loadTrainerRecentPrograms).mockResolvedValue({ kind: 'unavailable' });
    await renderPage();
    expect(screen.getByText(t.programsUnavailable)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Draft plan' })).toBeNull();
  });

  it('hides successful private program reads when client permission is revoked', async () => {
    vi.mocked(loadTrainerClients).mockResolvedValue({ kind: 'forbidden' });
    await renderPage();
    expect(screen.getByText(t.trainerAccessDenied)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Draft plan' })).toBeNull();
  });

  it('does not fetch programs before a successful initial capability check', async () => {
    vi.mocked(verifyTrainerAccess).mockResolvedValue({ kind: 'forbidden' });
    await renderPage();
    expect(loadTrainerRecentPrograms).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Draft plan' })).toBeNull();
  });
});
