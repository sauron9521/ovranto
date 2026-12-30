// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ChooseProgramPage from '../src/app/workspace/clients/[relationId]/select-program/page';
import AssignProgramPage from '../src/app/workspace/programs/[programId]/versions/[versionId]/assign/page';
import { loadTrainerClientProgress } from '../src/shared/api/trainer-client-progress';
import { loadTrainerProgramSelector } from '../src/shared/api/trainer-program-selector';
import { loadProgramAssignmentChoice } from '../src/shared/api/trainer-program-assignment';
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
vi.mock('@/features/training-programs', () => ({
  TrainerAssignVersionButton: () => <button>commit assignment</button>,
}));
vi.mock('@/shared/api/server-capability', () => ({
  verifyTrainerAccess: async () => ({ kind: 'allowed' }),
}));
vi.mock('@/shared/api/trainer-client-progress', () => ({ loadTrainerClientProgress: vi.fn() }));
vi.mock('@/shared/api/trainer-program-selector', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/shared/api/trainer-program-selector')>()),
  loadTrainerProgramSelector: vi.fn(),
}));
vi.mock('@/shared/api/trainer-program-assignment', () => ({
  loadProgramAssignmentChoice: vi.fn(),
}));

const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const relationId = uuid(1),
  programId = uuid(2),
  versionId = uuid(3),
  trainerId = uuid(4);
const t = getTrainerCopy('en');
const choicePath = '/workspace/clients/' + relationId + '/select-program';
const assignPath = '/workspace/programs/' + programId + '/versions/' + versionId + '/assign';

const cases = [
  { page: 10_000, total: 9, totalPages: 2, previous: 2 },
  { page: 7, total: 1, totalPages: 1, previous: 1 },
  { page: 7, total: 0, totalPages: 0, previous: 1 },
  { page: 10_000, total: 80_001, totalPages: 10_000, previous: 9999 },
];

describe('Trainer assignment chooser pagination', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it.each(cases)(
    'client-first recovers page $page with $total programs',
    async ({ page, total, totalPages, previous }) => {
      vi.mocked(loadTrainerClientProgress).mockResolvedValue({
        kind: 'ready',
        trainerId,
        athleteId: uuid(5),
        clientEmail: 'client@example.test',
        asOf: '2026-12-01T10:00:00Z',
        windowStart: '2026-11-01T10:00:00Z',
        activeProgramAssignments: 0,
        completedProgramWorkouts30d: 0,
      });
      vi.mocked(loadTrainerProgramSelector).mockResolvedValue({
        kind: 'ready',
        page,
        total,
        totalPages,
        programs: [],
        selection: { kind: 'not_found' },
      });
      render(
        await ChooseProgramPage({
          params: Promise.resolve({ relationId }),
          searchParams: Promise.resolve({
            page: String(page),
            programId,
            versionId,
            beforeVersion: '2',
          }),
        }),
      );
      const nav = within(screen.getByRole('navigation', { name: t.programChoicePages }));
      expect(nav.getByRole('link', { name: t.previousPage }).getAttribute('href')).toBe(
        choicePath + '?page=' + previous,
      );
      expect(nav.queryByRole('link', { name: t.nextPage })).toBeNull();
      expect(
        screen.getByText(total === 0 ? t.programChoiceNoPrograms : t.programChoicePageEmpty),
      ).toBeTruthy();
      expect(screen.queryByText('commit assignment')).toBeNull();
      expect(loadTrainerProgramSelector).toHaveBeenCalledTimes(1);
    },
  );

  it.each(cases)(
    'program-first recovers page $page with $total clients',
    async ({ page, total, totalPages, previous }) => {
      vi.mocked(loadProgramAssignmentChoice).mockResolvedValue({
        kind: 'ready',
        version: {
          id: versionId,
          programId,
          version: 1,
          title: 'Plan',
          status: 'PUBLISHED',
          publishedAt: '2026-12-01T10:00:00Z',
        },
        clients: { kind: 'ready', trainerId, page, total, totalPages, clients: [] },
        selection: null,
        selectionUnavailable: true,
      });
      render(
        await AssignProgramPage({
          params: Promise.resolve({ programId, versionId }),
          searchParams: Promise.resolve({ page: String(page), relationId }),
        }),
      );
      const nav = within(screen.getByRole('navigation', { name: t.programAssignClientPages }));
      expect(nav.getByRole('link', { name: t.previousPage }).getAttribute('href')).toBe(
        assignPath + (previous > 1 ? '?page=' + previous : ''),
      );
      expect(nav.queryByRole('link', { name: t.nextPage })).toBeNull();
      expect(
        screen.getByText(total === 0 ? t.clientsEmpty : t.programAssignClientPageEmpty),
      ).toBeTruthy();
      expect(screen.queryByText('commit assignment')).toBeNull();
      expect(loadProgramAssignmentChoice).toHaveBeenCalledTimes(1);
    },
  );
});
