import { describe, expect, it } from 'vitest';

import { loadTrainerPrograms, loadTrainerRecentPrograms } from '../src/shared/api/trainer-programs';
import { loadTrainerProgramSelector } from '../src/shared/api/trainer-program-selector';

const origin = 'https://trainer-api.internal.test';
const cookie = '__Host-sid=opaque';
const trainerId = 'abcdef12-0000-4000-8000-000000000001';
const foreignId = 'abcdef12-0000-4000-8000-000000000002';
const programId = 'abcdef12-0000-4000-8000-000000000003';
const versionId = 'abcdef12-0000-4000-8000-000000000004';
const record = {
  id: programId,
  trainerId,
  status: 'PUBLISHED',
  versions: [
    {
      id: versionId,
      version: 1,
      title: 'Private program',
      description: null,
      durationWeeks: 3,
      status: 'PUBLISHED',
      publishedAt: '2026-12-01T10:00:00.000Z',
    },
  ],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};
const loaders = [
  [
    'library',
    (send: typeof fetch, accountId?: string) =>
      loadTrainerPrograms(cookie, { page: 1 }, origin, send, accountId),
  ],
  [
    'dashboard',
    (send: typeof fetch, accountId?: string) =>
      loadTrainerRecentPrograms(cookie, origin, send, accountId),
  ],
  [
    'chooser',
    (send: typeof fetch, accountId?: string) =>
      loadTrainerProgramSelector(
        cookie,
        { page: 1, programId, expectedTrainerId: trainerId },
        origin,
        send,
        accountId,
      ),
  ],
] as const;

function backend(
  row: Record<string, unknown> = record,
  identity = () => Response.json({ id: trainerId }),
) {
  const calls: Request[] = [];
  const send: typeof fetch = async (input) => {
    const request = new Request(input);
    calls.push(request);
    const url = new URL(request.url);
    if (url.pathname === '/v1/users/me' || url.pathname === '/users/me') return identity();
    if (url.pathname.endsWith('/published-versions'))
      return Response.json({
        data: [{ ...record.versions[0], programId }],
        nextBeforeVersion: null,
      });
    const take = Number(url.searchParams.get('limit'));
    return Response.json({ data: [row], meta: { total: 1, skip: 0, take, totalPages: 1 } });
  };
  return { calls, send };
}

describe.each(loaders)('%s owner fence', (name, load) => {
  it('uses current capability identity without a separate /me GET', async () => {
    const { send, calls } = backend(record, () => {
      throw new Error('unexpected identity GET');
    });
    expect(await load(send, trainerId.toUpperCase())).toMatchObject({ kind: 'ready' });
    expect(calls[0]!.url).toContain('/v1/training-programs');
    expect(calls.every((r) => !new URL(r.url).pathname.endsWith('/users/me'))).toBe(true);
  });

  it('fails closed without any requests for malformed supplied identity', async () => {
    const { send, calls } = backend();
    expect(await load(send, 'invalid')).toEqual({
      kind: name === 'chooser' ? 'scope_unavailable' : 'unavailable',
    });
    expect(calls).toHaveLength(0);
  });

  it('rejects foreign projections when the current capability identity is supplied', async () => {
    const { send, calls } = backend({ ...record, trainerId: foreignId });
    expect(await load(send, trainerId)).toEqual({ kind: 'unavailable' });
    expect(calls.map((r) => new URL(r.url).pathname)).toEqual(['/v1/training-programs']);
  });

  it.each([foreignId, 'invalid', undefined])(
    'rejects owner %s even for an otherwise valid response',
    async (owner) => {
      const { send, calls } = backend({ ...record, trainerId: owner });
      expect(await load(send)).toEqual({ kind: 'unavailable' });
      expect(calls.some((r) => r.url.includes('/published-versions'))).toBe(false);
    },
  );

  it('accepts case-insensitive matching account UUIDs and uses uncached same-cookie identity', async () => {
    const { send, calls } = backend({ ...record, trainerId: trainerId.toUpperCase() });
    expect(await load(send)).toMatchObject({ kind: 'ready' });
    expect(calls[0]!.url).toBe(origin + '/v1/users/me');
    for (const request of calls) {
      expect(request.headers.get('cookie')).toBe(cookie);
      expect(request.cache).toBe('no-store');
      expect(request.redirect).toBe('error');
      expect(request.method).toBe('GET');
    }
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'unavailable'],
    [503, 'unavailable'],
  ] as const)('does not fetch programs when identity returns %i', async (status, kind) => {
    const { send, calls } = backend(record, () =>
      Response.json({ message: 'Unavailable' }, { status }),
    );
    expect(await load(send)).toEqual({
      kind: name === 'chooser' && kind === 'unavailable' ? 'scope_unavailable' : kind,
    });
    expect(calls.map((r) => new URL(r.url).pathname)).toEqual(['/v1/users/me']);
  });

  it('does not fetch programs for malformed identity', async () => {
    const { send, calls } = backend(record, () => Response.json({ id: 'invalid' }));
    expect(await load(send)).toEqual({
      kind: name === 'chooser' ? 'scope_unavailable' : 'unavailable',
    });
    expect(calls).toHaveLength(1);
  });

  it('uses the legacy identity URI only for explicit missing v1 route', async () => {
    let reads = 0;
    const { send, calls } = backend(record, () =>
      ++reads === 1
        ? Response.json({ message: 'Cannot GET /v1/users/me' }, { status: 404 })
        : Response.json({ id: trainerId }),
    );
    expect(await load(send)).toMatchObject({ kind: 'ready' });
    expect(calls.slice(0, 2).map((r) => new URL(r.url).pathname)).toEqual([
      '/v1/users/me',
      '/users/me',
    ]);
  });
});

describe.each(loaders)('%s list integrity', (_name, load) => {
  it('allows distinct latest versions, including a newer draft on a published program', async () => {
    const calls: string[] = [];
    const send: typeof fetch = async (input) => {
      const url = new URL(new Request(input).url);
      calls.push(url.pathname);
      if (url.pathname === '/v1/users/me') return Response.json({ id: trainerId });
      if (url.pathname.endsWith('/published-versions'))
        return Response.json({
          data: [{ ...record.versions[0], programId }],
          nextBeforeVersion: null,
        });
      const take = Number(url.searchParams.get('limit'));
      return Response.json({
        data: [
          record,
          {
            ...record,
            id: foreignId,
            versions: [
              {
                ...record.versions[0],
                id: 'abcdef12-0000-4000-8000-000000000005',
                version: 2,
                status: 'DRAFT',
                publishedAt: null,
              },
            ],
          },
        ],
        meta: { total: 2, skip: 0, take, totalPages: 1 },
      });
    };
    expect(await load(send)).toMatchObject({ kind: 'ready', total: 2 });
    expect(calls.slice(0, 2)).toEqual(['/v1/users/me', '/v1/training-programs']);
    expect(calls.filter((path) => path === '/v1/users/me')).toHaveLength(1);
    expect(calls.filter((path) => path === '/v1/training-programs')).toHaveLength(1);
  });
  it.each([
    ['mixed owner', { ...record, id: foreignId, trainerId: foreignId }],
    ['case variant duplicate', { ...record, id: programId.toUpperCase() }],
    ['colliding latest version UUID', { ...record, id: foreignId }],
    [
      'case variant colliding latest version UUID',
      {
        ...record,
        id: foreignId,
        versions: [{ ...record.versions[0], id: versionId.toUpperCase() }],
      },
    ],
    [
      'invalid latest version number',
      {
        ...record,
        id: foreignId,
        versions: [
          { ...record.versions[0], id: 'abcdef12-0000-4000-8000-000000000005', version: 0 },
        ],
      },
    ],
    [
      'out-of-range latest version number',
      {
        ...record,
        id: foreignId,
        versions: [
          {
            ...record.versions[0],
            id: 'abcdef12-0000-4000-8000-000000000005',
            version: 2147483648,
          },
        ],
      },
    ],
    [
      'missing latest version number',
      {
        ...record,
        id: foreignId,
        versions: [
          { ...record.versions[0], id: 'abcdef12-0000-4000-8000-000000000005', version: undefined },
        ],
      },
    ],
    [
      'invalid latest version status',
      {
        ...record,
        id: foreignId,
        versions: [
          { ...record.versions[0], id: 'abcdef12-0000-4000-8000-000000000005', status: 'ARCHIVED' },
        ],
      },
    ],
    [
      'invalid latest version ID',
      { ...record, id: foreignId, versions: [{ ...record.versions[0], id: 'invalid' }] },
    ],
  ] as const)('rejects the whole page: %s', async (_label, second) => {
    const calls: string[] = [];
    const send: typeof fetch = async (input) => {
      const url = new URL(new Request(input).url);
      calls.push(url.pathname);
      if (url.pathname === '/v1/users/me') return Response.json({ id: trainerId });
      const take = Number(url.searchParams.get('limit'));
      return Response.json({
        data: [record, second],
        meta: { total: 2, skip: 0, take, totalPages: 1 },
      });
    };
    expect(await load(send)).toEqual({ kind: 'unavailable' });
    expect(calls).toEqual(['/v1/users/me', '/v1/training-programs']);
  });
});

describe('client-first chooser joins the verified account to the collaboration', () => {
  const query = { page: 1, programId, versionId, expectedTrainerId: trainerId };

  it('rejects a different current account before loading programs or versions', async () => {
    const { send, calls } = backend({ ...record, trainerId: foreignId }, () =>
      Response.json({ id: foreignId }),
    );
    expect(await loadTrainerProgramSelector(cookie, query, origin, send)).toEqual({
      kind: 'scope_unavailable',
    });
    expect(calls.map((r) => new URL(r.url).pathname)).toEqual(['/v1/users/me']);
  });

  it.each([
    ['ordinary 404', () => Response.json({ message: 'Account not found' }, { status: 404 })],
    ['429', () => new Response(null, { status: 429 })],
    ['503', () => new Response(null, { status: 503 })],
    ['malformed UUID', () => Response.json({ id: 'bad' })],
    ['invalid JSON', () => new Response('{invalid', { status: 200 })],
    [
      'transport failure',
      () => {
        throw new Error('unavailable');
      },
    ],
  ])('marks identity failure %s as a whole-page scope failure', async (_label, identity) => {
    const { send, calls } = backend(record, identity);
    expect(await loadTrainerProgramSelector(cookie, query, origin, send)).toEqual({
      kind: 'scope_unavailable',
    });
    expect(calls).toHaveLength(1);
  });

  it('rejects malformed expected trainer identity without a request', async () => {
    const { send, calls } = backend();
    expect(
      await loadTrainerProgramSelector(
        cookie,
        { ...query, expectedTrainerId: 'bad' },
        origin,
        send,
      ),
    ).toEqual({
      kind: 'scope_unavailable',
    });
    expect(calls).toHaveLength(0);
  });

  it('accepts the same account case-insensitively with exactly the existing request budget', async () => {
    const { send, calls } = backend();
    expect(
      await loadTrainerProgramSelector(
        cookie,
        { ...query, expectedTrainerId: trainerId.toUpperCase() },
        origin,
        send,
      ),
    ).toMatchObject({
      kind: 'ready',
      selection: { kind: 'ready', selectedVersion: { id: versionId } },
    });
    expect(calls.map((r) => new URL(r.url).pathname)).toEqual([
      '/v1/users/me',
      '/v1/training-programs',
      '/v1/training-programs/' + programId + '/published-versions',
    ]);
  });
});
