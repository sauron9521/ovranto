// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ClientProgressPage from '../src/app/workspace/clients/[relationId]/page';
import { loadVerifiedTrainerClientProgress } from '../src/shared/api/trainer-client-progress';
import { loadTrainerClientAssignments } from '../src/shared/api/trainer-client-assignments';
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
  verifyTrainerAccess: async () => ({ kind: 'allowed', accountId: trainerId }),
}));
vi.mock('@/shared/api/trainer-client-progress', () => ({
  loadVerifiedTrainerClientProgress: vi.fn(),
}));
vi.mock('@/shared/api/trainer-client-assignments', async (original) => ({
  ...(await original<typeof import('../src/shared/api/trainer-client-assignments')>()),
  loadTrainerClientAssignments: vi.fn(),
}));

const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const relationId = uuid(1);
const trainerId = uuid(2);
const athleteId = uuid(3);
const t = getTrainerCopy('en');
const path = '/workspace/clients/' + relationId;
const email = 'client@example.test';
const assignment = { id: uuid(4), title: 'Assigned plan', version: 1, status: 'ACTIVE' as const };

async function renderPage(page: number) {
  render(
    await ClientProgressPage({
      params: Promise.resolve({ relationId }),
      searchParams: Promise.resolve({ assignmentsPage: String(page) }),
    }),
  );
}

describe('Trainer client detail assignment pagination', () => {
  beforeEach(() => {
    vi.mocked(loadVerifiedTrainerClientProgress).mockResolvedValue({
      kind: 'ready',
      trainerId,
      athleteId,
      clientEmail: email,
      asOf: '2026-12-01T10:00:00Z',
      windowStart: '2026-11-01T10:00:00Z',
      activeProgramAssignments: 1,
      completedProgramWorkouts30d: 0,
    });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it.each([
    { page: 10000, total: 9, totalPages: 2, previous: 2 },
    { page: 7, total: 1, totalPages: 1, previous: 1 },
    { page: 7, total: 0, totalPages: 0, previous: 1 },
  ])(
    'recovers page $page with $total assignments directly',
    async ({ page, total, totalPages, previous }) => {
      vi.mocked(loadTrainerClientAssignments).mockResolvedValue({
        kind: 'ready',
        page,
        total,
        totalPages,
        assignments: [],
      });
      await renderPage(page);
      expect(screen.getByText(t.clientAssignmentsPageEmpty)).toBeTruthy();
      expect(screen.queryByText(t.clientAssignmentsEmpty)).toBeNull();
      const nav = within(screen.getByRole('navigation', { name: t.clientAssignmentsPagination }));
      expect(nav.getByRole('link', { name: t.previousPage }).getAttribute('href')).toBe(
        path + '?assignmentsPage=' + previous,
      );
      expect(nav.queryByRole('link', { name: t.nextPage })).toBeNull();
      expect(nav.queryByText(t.pageLabel + ' ' + page + ' / ' + totalPages)).toBeNull();
      expect(loadTrainerClientAssignments).toHaveBeenCalledTimes(1);
      expect(loadTrainerClientAssignments).toHaveBeenCalledWith(
        '__Host-sid=opaque',
        relationId,
        page,
        expect.objectContaining({ trainerId, athleteId }),
      );
    },
  );

  it('renders genuine first-page empty without navigation', async () => {
    vi.mocked(loadTrainerClientAssignments).mockResolvedValue({
      kind: 'ready',
      page: 1,
      total: 0,
      totalPages: 0,
      assignments: [],
    });
    await renderPage(1);
    expect(screen.getByText(t.clientAssignmentsEmpty)).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: t.clientAssignmentsPagination })).toBeNull();
  });

  it('retains ordinary pagination and does not generate a link beyond the page parser bound', async () => {
    vi.mocked(loadTrainerClientAssignments).mockResolvedValue({
      kind: 'ready',
      page: 10000,
      total: 80001,
      totalPages: 10001,
      assignments: [assignment],
    });
    await renderPage(10000);
    const nav = within(screen.getByRole('navigation', { name: t.clientAssignmentsPagination }));
    expect(nav.getByRole('link', { name: t.previousPage }).getAttribute('href')).toBe(
      path + '?assignmentsPage=9999',
    );
    expect(nav.queryByRole('link', { name: t.nextPage })).toBeNull();
    expect(screen.getByText(assignment.title)).toBeTruthy();
  });

  it('navigates a valid first page forward', async () => {
    vi.mocked(loadTrainerClientAssignments).mockResolvedValue({
      kind: 'ready',
      page: 1,
      total: 9,
      totalPages: 2,
      assignments: [assignment],
    });
    await renderPage(1);
    const nav = within(screen.getByRole('navigation', { name: t.clientAssignmentsPagination }));
    expect(nav.getByRole('link', { name: t.nextPage }).getAttribute('href')).toBe(
      path + '?assignmentsPage=2',
    );
    expect(nav.queryByRole('link', { name: t.previousPage })).toBeNull();
  });

  it.each(['unauthenticated', 'forbidden', 'not_found'] as const)(
    'hides previously loaded private progress after %s',
    async (kind) => {
      vi.mocked(loadTrainerClientAssignments).mockResolvedValue({ kind });
      await renderPage(7);
      expect(screen.queryByText(email)).toBeNull();
      expect(screen.queryByRole('region', { name: t.clientActiveAssignments })).toBeNull();
      expect(screen.queryByRole('navigation', { name: t.clientAssignmentsPagination })).toBeNull();
    },
  );
});
