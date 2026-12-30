import { describe, expect, it } from 'vitest';

import { loadTrainerClients, parseTrainerClientsPage } from '../src/shared/api/trainer-clients';

const apiOrigin = 'https://api.internal.test';
const cookie = '__Host-sid=opaque';

const relationId = '123e4567-e89b-42d3-a456-426614174000';
const trainerId = '123e4567-e89b-42d3-a456-426614174010';
const athleteId = '123e4567-e89b-42d3-a456-426614174011';

function withOwner(send: typeof fetch): typeof fetch {
  return async (input, init) =>
    new URL(new Request(input, init).url).pathname === '/v1/users/me'
      ? Response.json({ id: trainerId })
      : send(input, init);
}
const record = {
  id: relationId,
  trainerId,
  athleteId,
  trainer: { id: trainerId, email: 'trainer@example.test', role: 'ATHLETE' },
  status: 'ACTIVE',
  athlete: { id: athleteId, email: 'athlete@example.test', role: 'ATHLETE' },
};

const pageResponse = {
  data: [record],
  meta: { total: 9, skip: 8, take: 8, totalPages: 2 },
};

describe('Trainer dashboard read boundary', () => {
  it.each([
    [undefined, 1],
    [['1', '2'], 1],
    ['0', 1],
    ['-1', 1],
    ['1e3', 1],
    ['1.1', 1],
    ['10001', 1],
    ['20', 20],
    ['10000', 10000],
  ])('parses bounded page input %j', (value, expected) => {
    expect(parseTrainerClientsPage(value)).toBe(expected);
  });

  it('never loads private data without a cookie or with unbounded pagination', async () => {
    let calls = 0;
    const send: typeof fetch = async () => {
      calls += 1;
      return Response.json(pageResponse);
    };
    expect(await loadTrainerClients('', 1, apiOrigin, send)).toEqual({
      kind: 'unauthenticated',
    });
    expect(await loadTrainerClients(cookie, 0, apiOrigin, send)).toEqual({
      kind: 'unavailable',
    });
    expect(await loadTrainerClients(cookie, 10001, apiOrigin, send)).toEqual({
      kind: 'unavailable',
    });
    expect(calls).toBe(0);
  });

  it('uses the fresh capability account without /me and rejects a foreign relationship', async () => {
    const requests: Request[] = [];
    const send: typeof fetch = async (request) => {
      requests.push(new Request(request));
      return Response.json(pageResponse);
    };
    expect(await loadTrainerClients(cookie, 2, apiOrigin, send, trainerId)).toMatchObject({
      kind: 'ready',
      trainerId,
    });
    expect(requests.map((r) => new URL(r.url).pathname)).toEqual(['/v1/trainer-athletes']);
    expect(await loadTrainerClients(cookie, 2, apiOrigin, send, 'invalid')).toEqual({
      kind: 'unavailable',
    });
    expect(requests).toHaveLength(1);
    expect(await loadTrainerClients(cookie, 2, apiOrigin, send, athleteId)).toEqual({
      kind: 'unavailable',
    });
    expect(requests.map((r) => new URL(r.url).pathname)).toEqual([
      '/v1/trainer-athletes',
      '/v1/trainer-athletes',
    ]);
  });

  it('uses only a fixed server API origin and asks for scoped active rows with strict transport', async () => {
    const requests: Request[] = [];
    const send: typeof fetch = async (request) => {
      const seen = new Request(request);
      requests.push(seen);
      return new URL(seen.url).pathname === '/v1/users/me'
        ? Response.json({ id: trainerId })
        : Response.json(pageResponse);
    };
    const result = await loadTrainerClients(cookie, 2, apiOrigin, send);
    expect(result).toEqual({
      kind: 'ready',
      trainerId,
      clients: [{ id: relationId, athleteId, email: 'athlete@example.test' }],
      page: 2,
      total: 9,
      totalPages: 2,
    });
    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      '/v1/users/me',
      '/v1/trainer-athletes',
    ]);
    const seen = requests[1]!;
    const url = new URL(seen.url);
    expect(url.origin).toBe(apiOrigin);
    expect(url.pathname).toBe('/v1/trainer-athletes');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: '2',
      limit: '8',
      status: 'ACTIVE',
      scope: 'trainer',
    });
    for (const request of requests) {
      expect(new URL(request.url).origin).toBe(apiOrigin);
      expect(request.headers.get('cookie')).toBe(cookie);
      expect(request.headers.get('authorization')).toBeNull();
      expect(request.credentials).toBe('omit');
      expect(request.redirect).toBe('error');
      expect(request.cache).toBe('no-store');
      expect(request.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('preserves trainer scope, filters and pagination on the legacy fallback', async () => {
    const urls: URL[] = [];
    const result = await loadTrainerClients(cookie, 2, apiOrigin, async (input) => {
      const url = new URL(new Request(input).url);
      urls.push(url);
      if (url.pathname === '/v1/users/me') return Response.json({ id: trainerId });
      if (url.pathname === '/v1/trainer-athletes') {
        return Response.json(
          { message: 'Cannot GET ' + url.pathname + url.search },
          { status: 404 },
        );
      }
      return Response.json(pageResponse);
    });
    expect(result.kind).toBe('ready');
    expect(urls.map((url) => url.pathname)).toEqual([
      '/v1/users/me',
      '/v1/trainer-athletes',
      '/trainer-athletes',
    ]);
    expect(urls[2]!.search).toBe(urls[1]!.search);
    expect(urls[2]!.searchParams.get('scope')).toBe('trainer');
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [429, 'unavailable'],
    [500, 'unavailable'],
  ] as const)('fails closed on API HTTP %i', async (status, kind) => {
    const result = await loadTrainerClients(
      cookie,
      1,
      apiOrigin,
      withOwner(async () => new Response(null, { status })),
    );
    expect(result).toEqual({ kind });
  });

  it('does not render incomplete, redacted or mismatched active data', async () => {
    const records = [
      { ...pageResponse, data: [{ ...record, status: 'PENDING' }] },
      { ...pageResponse, data: [{ ...record, athlete: { id: athleteId } }] },
      { ...pageResponse, meta: { ...pageResponse.meta, take: 100 } },
      { ...pageResponse, data: Array.from({ length: 9 }, () => record) },
      { ...pageResponse, meta: { ...pageResponse.meta, total: -1 } },
    ];
    for (const payload of records) {
      expect(
        await loadTrainerClients(
          cookie,
          2,
          apiOrigin,
          withOwner(async () => Response.json(payload)),
        ),
      ).toEqual({ kind: 'unavailable' });
    }
  });

  it.each([
    { ...pageResponse, meta: { ...pageResponse.meta, totalPages: 3 } },
    { ...pageResponse, meta: { ...pageResponse.meta, total: 8, totalPages: 1 } },
    { ...pageResponse, meta: { ...pageResponse.meta, skip: 0 } },
    {
      data: [record, { ...record, id: relationId.toUpperCase() }],
      meta: { total: 10, skip: 8, take: 8, totalPages: 2 },
    },
    { ...pageResponse, data: [{ ...record, id: '..' }] },
    { ...pageResponse, data: [{ ...record, athlete: { ...record.athlete, email: '' } }] },
    {
      ...pageResponse,
      data: [{ ...record, athlete: { ...record.athlete, email: 'a@@example.test' } }],
    },
    {
      ...pageResponse,
      data: [
        { ...record, athlete: { ...record.athlete, email: 'a'.repeat(320) + '@example.test' } },
      ],
    },
    { ...pageResponse, data: [null] },
  ])('rejects inconsistent metadata and invalid or duplicate rows %#', async (payload) => {
    expect(
      await loadTrainerClients(
        cookie,
        2,
        apiOrigin,
        withOwner(async () => Response.json(payload)),
      ),
    ).toEqual({ kind: 'unavailable' });
  });

  it.each([
    {
      trainerId: '123e4567-e89b-42d3-a456-426614174099',
      trainer: { id: '123e4567-e89b-42d3-a456-426614174099' },
    },
    { trainer: { id: '123e4567-e89b-42d3-a456-426614174099' } },
    { athleteId: '123e4567-e89b-42d3-a456-426614174098' },
    {
      athleteId: '123e4567-e89b-42d3-a456-426614174010',
      athlete: { id: '123e4567-e89b-42d3-a456-426614174010', email: 'athlete@example.test' },
    },
    { athleteId: 'not-a-uuid', athlete: { id: 'not-a-uuid', email: 'athlete@example.test' } },
  ])('rejects foreign, inconsistent or self collaboration %#', async (patch) => {
    const owner = '123e4567-e89b-42d3-a456-426614174010';
    const athlete = '123e4567-e89b-42d3-a456-426614174011';
    const row = {
      id: relationId,
      trainerId: owner,
      athleteId: athlete,
      status: 'ACTIVE',
      trainer: { id: owner },
      athlete: { id: athlete, email: 'athlete@example.test' },
      ...patch,
    };
    const result = await loadTrainerClients(cookie, 2, apiOrigin, async (input) => {
      if (new URL(new Request(input).url).pathname === '/v1/users/me')
        return Response.json({ id: owner });
      return Response.json({ ...pageResponse, data: [row] });
    });
    expect(result).toEqual({ kind: 'unavailable' });
  });

  it('rejects the entire page when a valid row is followed by a foreign collaboration', async () => {
    const foreign = '123e4567-e89b-42d3-a456-426614174099';
    const result = await loadTrainerClients(
      cookie,
      2,
      apiOrigin,
      withOwner(async () =>
        Response.json({
          data: [
            record,
            {
              ...record,
              id: '123e4567-e89b-42d3-a456-426614174001',
              trainerId: foreign,
              trainer: { id: foreign },
            },
          ],
          meta: { ...pageResponse.meta, total: 10 },
        }),
      ),
    );
    expect(result).toEqual({ kind: 'unavailable' });
  });

  it('compares participant UUIDs case-insensitively without changing contact data', async () => {
    const result = await loadTrainerClients(
      cookie,
      2,
      apiOrigin,
      withOwner(async () =>
        Response.json({
          ...pageResponse,
          data: [
            {
              ...record,
              trainerId: trainerId.toUpperCase(),
              athlete: { ...record.athlete, id: athleteId.toUpperCase() },
            },
          ],
        }),
      ),
    );
    expect(result).toEqual({
      kind: 'ready',
      trainerId,
      clients: [{ id: relationId, athleteId, email: record.athlete.email }],
      page: 2,
      total: 9,
      totalPages: 2,
    });
  });

  it('rejects duplicate athlete identities even with distinct relationship IDs', async () => {
    const payload = {
      data: [
        record,
        {
          ...record,
          id: '123e4567-e89b-42d3-a456-426614174001',
          athleteId: athleteId.toUpperCase(),
        },
      ],
      meta: { ...pageResponse.meta, total: 10 },
    };
    expect(
      await loadTrainerClients(
        cookie,
        2,
        apiOrigin,
        withOwner(async () => Response.json(payload)),
      ),
    ).toEqual({ kind: 'unavailable' });
  });

  it.each([401, 403, 429, 500])(
    'does not read relationships after identity HTTP %i',
    async (status) => {
      const paths: string[] = [];
      const result = await loadTrainerClients(cookie, 2, apiOrigin, async (input) => {
        paths.push(new URL(new Request(input).url).pathname);
        return new Response(null, { status });
      });
      expect(result.kind).toBe(
        status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : 'unavailable',
      );
      expect(paths).toEqual(['/v1/users/me']);
    },
  );

  it('rejects malformed authenticated identities without fetching private rows', async () => {
    const paths: string[] = [];
    const result = await loadTrainerClients(cookie, 2, apiOrigin, async (input) => {
      paths.push(new URL(new Request(input).url).pathname);
      return Response.json({ id: 'invalid' });
    });
    expect(result).toEqual({ kind: 'unavailable' });
    expect(paths).toEqual(['/v1/users/me']);
  });

  it('preserves explicit missing-route fallback for the identity read', async () => {
    const paths: string[] = [];
    const result = await loadTrainerClients(cookie, 2, apiOrigin, async (input) => {
      const path = new URL(new Request(input).url).pathname;
      paths.push(path);
      if (path === '/v1/users/me')
        return Response.json({ message: 'Cannot GET /v1/users/me' }, { status: 404 });
      if (path === '/users/me') return Response.json({ id: trainerId });
      return Response.json(pageResponse);
    });
    expect(result.kind).toBe('ready');
    expect(paths).toEqual(['/v1/users/me', '/users/me', '/v1/trainer-athletes']);
  });

  it('accepts a consistent empty out-of-range page without a repeated relationship request', async () => {
    let calls = 0;
    const result = await loadTrainerClients(
      cookie,
      2,
      apiOrigin,
      withOwner(async () => {
        calls += 1;
        return Response.json({ data: [], meta: { total: 1, skip: 8, take: 8, totalPages: 1 } });
      }),
    );
    expect(result).toEqual({
      kind: 'ready',
      trainerId,
      clients: [],
      page: 2,
      total: 1,
      totalPages: 1,
    });
    expect(calls).toBe(1);
  });

  it('fails closed on unsafe origin, redirect, malformed JSON or network outage', async () => {
    let calls = 0;
    const unsafe = await loadTrainerClients(
      cookie,
      1,
      'https://person:secret@api.test',
      async () => {
        calls += 1;
        return Response.json(pageResponse);
      },
    );
    expect(unsafe).toEqual({ kind: 'unavailable' });
    expect(calls).toBe(0);

    for (const send of [
      async () => new Response(null, { status: 302, headers: { location: 'https://evil.test' } }),
      async () => new Response('{bad', { status: 200 }),
      async () => {
        throw new Error('sensitive internal API error');
      },
    ]) {
      expect(await loadTrainerClients(cookie, 2, apiOrigin, withOwner(send))).toEqual({
        kind: 'unavailable',
      });
    }
  });

  it('represents an empty relationship list without making up client metrics', async () => {
    const result = await loadTrainerClients(
      cookie,
      1,
      apiOrigin,
      withOwner(async () =>
        Response.json({ data: [], meta: { total: 0, skip: 0, take: 8, totalPages: 0 } }),
      ),
    );
    expect(result).toEqual({
      kind: 'ready',
      trainerId,
      clients: [],
      page: 1,
      total: 0,
      totalPages: 0,
    });
  });
});
