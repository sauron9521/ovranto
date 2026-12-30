import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProgramAssignmentChoice } from '../src/shared/api/trainer-program-assignment';
import { loadTrainerProgram } from '../src/shared/api/trainer-programs';
import { loadTrainerPublishedVersion } from '../src/shared/api/trainer-program-versions';
import { loadTrainerClients } from '../src/shared/api/trainer-clients';
import { loadTrainerClientProgress } from '../src/shared/api/trainer-client-progress';
import { programAssignmentHref } from '../src/shared/lib/program-assignment-path';

vi.mock('../src/shared/api/trainer-programs', () => ({ loadTrainerProgram: vi.fn() }));
vi.mock('../src/shared/api/trainer-program-versions', () => ({
  loadTrainerPublishedVersion: vi.fn(),
}));
vi.mock('../src/shared/api/trainer-clients', () => ({ loadTrainerClients: vi.fn() }));
vi.mock('../src/shared/api/trainer-client-progress', () => ({
  loadTrainerClientProgress: vi.fn(),
}));

const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const programId = uuid(1),
  versionId = uuid(2),
  relationId = uuid(3);
const version = {
  id: versionId,
  programId,
  version: 1,
  title: 'Plan',
  status: 'PUBLISHED' as const,
  publishedAt: '2026-12-01T10:00:00Z',
};
const program = {
  kind: 'ready' as const,
  trainerId: uuid(4),
  createdAt: null,
  updatedAt: null,
  status: 'PUBLISHED' as const,
  latest: {
    id: uuid(5),
    version: 2,
    title: 'Next draft',
    description: null,
    durationWeeks: 2,
    status: 'DRAFT' as const,
  },
};
const published = {
  kind: 'ready' as const,
  version,
  preview: {
    id: versionId,
    programId,
    version: 1,
    title: 'Plan',
    description: null,
    durationWeeks: 2,
    days: [],
    createdAt: null,
    updatedAt: null,
    exerciseTypes: {},
  },
};
const client = { id: relationId, athleteId: uuid(6), email: 'athlete@example.test' };
const clients = {
  kind: 'ready' as const,
  trainerId: program.trainerId,
  clients: [client],
  page: 1,
  total: 1,
  totalPages: 1,
};
const progress = {
  kind: 'ready' as const,
  clientEmail: client.email,
  trainerId: program.trainerId,
  athleteId: uuid(6),
  asOf: '2026-12-01T10:00:00Z',
  windowStart: '2026-11-01T10:00:00Z',
  activeProgramAssignments: 0,
  completedProgramWorkouts30d: 0,
};
const load = (selection: string | string[] | undefined = undefined) =>
  loadProgramAssignmentChoice('cookie', programId, versionId, 1, selection);

describe('program-first assignment choice', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(loadTrainerProgram).mockResolvedValue(program);
    vi.mocked(loadTrainerPublishedVersion).mockResolvedValue(published);
    vi.mocked(loadTrainerClients).mockResolvedValue(clients);
    vi.mocked(loadTrainerClientProgress).mockResolvedValue(progress);
  });
  it('keeps the fixed published version even when a newer draft exists', async () => {
    const result = await load(relationId);
    expect(result).toMatchObject({
      kind: 'ready',
      version,
      selection: { id: client.id, email: client.email },
      selectionUnavailable: false,
    });
    expect(loadTrainerPublishedVersion).toHaveBeenCalledExactlyOnceWith(
      'cookie',
      programId,
      versionId,
      undefined,
      fetch,
    );
    expect(loadTrainerClientProgress).toHaveBeenCalledExactlyOnceWith(
      'cookie',
      relationId,
      undefined,
      fetch,
    );
  });
  it('supplies the same trusted capability identity to the parent and client-list readers', async () => {
    const accountId = program.trainerId;
    expect(
      await loadProgramAssignmentChoice(
        'cookie',
        programId,
        versionId,
        1,
        relationId,
        undefined,
        fetch,
        accountId,
      ),
    ).toMatchObject({ kind: 'ready' });
    expect(loadTrainerProgram).toHaveBeenCalledExactlyOnceWith(
      'cookie',
      programId,
      undefined,
      fetch,
      accountId,
    );
    expect(loadTrainerClients).toHaveBeenCalledExactlyOnceWith(
      'cookie',
      1,
      undefined,
      fetch,
      accountId,
    );
  });

  it('rejects a program owned by a different trainer than the verified client-list owner', async () => {
    vi.mocked(loadTrainerClients).mockResolvedValue({ ...clients, trainerId: uuid(99) });
    expect(await load(relationId)).toEqual({ kind: 'unavailable' });
    expect(loadTrainerClientProgress).not.toHaveBeenCalled();
  });

  it('requires a selection before rendering a commit action', async () => {
    expect(await load()).toMatchObject({
      kind: 'ready',
      selection: null,
      selectionUnavailable: false,
    });
    expect(loadTrainerClientProgress).not.toHaveBeenCalled();
  });
  it.each([uuid(99), 'bad', [relationId, relationId]])(
    'rejects non-page or ambiguous selection %j',
    async (selection) => {
      expect(await load(selection)).toMatchObject({
        kind: 'ready',
        selection: null,
        selectionUnavailable: true,
      });
      expect(loadTrainerClientProgress).not.toHaveBeenCalled();
    },
  );
  it.each(['DRAFT', 'ARCHIVED'] as const)(
    'blocks %s before reading client data',
    async (status) => {
      vi.mocked(loadTrainerProgram).mockResolvedValue({ ...program, status });
      expect(await load(relationId)).toEqual({ kind: 'ineligible' });
      expect(loadTrainerPublishedVersion).not.toHaveBeenCalled();
      expect(loadTrainerClients).not.toHaveBeenCalled();
    },
  );
  it.each(['not_found', 'forbidden', 'unauthenticated', 'unavailable'] as const)(
    'suppresses client reads on version failure %s',
    async (kind) => {
      vi.mocked(loadTrainerPublishedVersion).mockResolvedValue({ kind });
      expect(await load(relationId)).toEqual({ kind });
      expect(loadTrainerClients).not.toHaveBeenCalled();
    },
  );
  it.each(['not_found', 'forbidden', 'unauthenticated', 'unavailable'] as const)(
    'discards partial results after collaboration failure %s',
    async (kind) => {
      vi.mocked(loadTrainerClientProgress).mockResolvedValue({ kind });
      expect(await load(relationId)).toEqual({ kind });
    },
  );
  it('rejects changed identity or malformed lists', async () => {
    vi.mocked(loadTrainerClientProgress).mockResolvedValue({
      ...progress,
      clientEmail: 'changed@example.test',
    });
    expect(await load(relationId)).toEqual({ kind: 'unavailable' });
    vi.mocked(loadTrainerClients).mockResolvedValue({
      ...clients,
      clients: [client, client],
      total: 2,
    });
    expect(await load()).toEqual({ kind: 'unavailable' });
    vi.mocked(loadTrainerClients).mockResolvedValue({
      ...clients,
      clients: [{ ...client, id: 'invalid' }],
    });
    expect(await load()).toEqual({ kind: 'unavailable' });
  });
  it.each(['trainerId', 'athleteId'] as const)(
    'rejects changed %s despite matching email',
    async (field) => {
      vi.mocked(loadTrainerClientProgress).mockResolvedValue({ ...progress, [field]: uuid(99) });
      expect(await load(relationId)).toEqual({ kind: 'unavailable' });
    },
  );

  it('does not fetch for invalid IDs or missing session', async () => {
    expect(await loadProgramAssignmentChoice('', programId, versionId, 1, undefined)).toEqual({
      kind: 'unauthenticated',
    });
    expect(await loadProgramAssignmentChoice('cookie', programId, 'bad', 1, undefined)).toEqual({
      kind: 'not_found',
    });
    expect(loadTrainerProgram).not.toHaveBeenCalled();
  });
  it('encodes path and page selection without retaining stale clients across pages', () => {
    expect(programAssignmentHref(programId, versionId, 2, relationId)).toBe(
      '/workspace/programs/' +
        programId +
        '/versions/' +
        versionId +
        '/assign?page=2&relationId=' +
        relationId,
    );
    expect(programAssignmentHref(programId, versionId, 3)).toMatch(/\?page=3$/);
  });
});
