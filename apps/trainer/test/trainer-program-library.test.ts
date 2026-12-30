import { describe, expect, it, vi } from 'vitest';

import {
  loadTrainerProgram,
  loadTrainerPrograms as loadTrainerProgramsWithIdentity,
  parseTrainerProgramsQuery,
  trainerProgramsHref,
} from '../src/shared/api/trainer-programs';

const origin = 'https://trainer-api.internal.test';
const cookie = '__Host-session=opaque';
const id = '123e4567-e89b-42d3-a456-426614174000';
const latest = {
  id: '123e4567-e89b-42d3-a456-426614174001',
  version: 1,
  title: 'Full body',
  status: 'DRAFT',
  description: 'Strength training',
  durationWeeks: 6,
};
const trainerId = '123e4567-e89b-42d3-a456-426614174002';

// These tests exercise resource responses; the independent account transport is
// covered by trainer-program-ownership.test.ts. Supply the successful identity fixture.
function withIdentity(send: typeof fetch): typeof fetch {
  return async (input, init) =>
    new URL(new Request(input).url).pathname === '/v1/users/me'
      ? Response.json({ id: trainerId })
      : send(input, init);
}
function loadTrainerPrograms(
  cookieHeader: string,
  query: Parameters<typeof loadTrainerProgramsWithIdentity>[1],
  configuredOrigin: string,
  send: typeof fetch,
) {
  return loadTrainerProgramsWithIdentity(cookieHeader, query, configuredOrigin, withIdentity(send));
}

const createdAt = '2026-12-01T10:00:00.000Z',
  updatedAt = '2026-12-06T12:00:00.000Z';
const record = { id, trainerId, status: 'DRAFT', versions: [latest], createdAt, updatedAt };

describe('Trainer program library', () => {
  it('normalizes invalid input and preserves a filter across page links', () => {
    expect(parseTrainerProgramsQuery(['2', '3'], 'INVALID')).toEqual({
      page: 1,
      status: undefined,
    });
    expect(parseTrainerProgramsQuery('10001', undefined).page).toBe(1);
    expect(parseTrainerProgramsQuery('2', 'DRAFT')).toEqual({ page: 2, status: 'DRAFT' });
    expect(trainerProgramsHref(2, 'DRAFT')).toBe('/workspace/programs?status=DRAFT&page=2');
  });

  it('requests a bounded owner-scoped v1 page with the filter on the server', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json({ data: [record], meta: { total: 13, skip: 12, take: 12, totalPages: 2 } }),
      );
    await expect(
      loadTrainerPrograms(cookie, { page: 2, status: 'DRAFT' }, origin, send),
    ).resolves.toEqual({
      kind: 'ready',
      programs: [{ id, status: 'DRAFT', title: 'Full body', updatedAt }],
      total: 13,
      totalPages: 2,
    });
    const request = new Request(send.mock.calls[0]![0]);
    expect(request.url).toBe(origin + '/v1/training-programs?page=2&limit=12&status=DRAFT');
    expect(request.headers.get('cookie')).toBe(cookie);
    expect(request.cache).toBe('no-store');
    expect(request.redirect).toBe('error');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('rejects a response that does not match the requested filter', async () => {
    const response = { data: [record], meta: { total: 1, skip: 0, take: 12, totalPages: 1 } };
    await expect(
      loadTrainerPrograms(cookie, { page: 1, status: 'ARCHIVED' }, origin, async () =>
        Response.json(response),
      ),
    ).resolves.toEqual({ kind: 'unavailable' });
  });

  it('distinguishes a missing or foreign program from an unavailable response', async () => {
    const send = vi.fn(async () =>
      Response.json({ message: 'Training program not found' }, { status: 404 }),
    );
    await expect(loadTrainerProgram(cookie, id, origin, send, trainerId)).resolves.toEqual({
      kind: 'not_found',
    });
    expect(send).toHaveBeenCalledTimes(1);
    await expect(loadTrainerProgram(cookie, 'malformed', origin, send)).resolves.toEqual({
      kind: 'not_found',
    });
    expect(send).toHaveBeenCalledTimes(1);
    await expect(
      loadTrainerProgram(
        cookie,
        id,
        origin,
        async () => Response.json({ ...record, id: 'wrong-id' }),
        trainerId,
      ),
    ).resolves.toEqual({ kind: 'unavailable' });
  });

  it('returns just the verified latest version metadata', async () => {
    await expect(
      loadTrainerProgram(
        cookie,
        id,
        origin,
        async (input) => {
          expect(new Request(input).url).toBe(origin + '/v1/training-programs/' + id);
          return Response.json(record);
        },
        trainerId,
      ),
    ).resolves.toEqual({ kind: 'ready', trainerId, status: 'DRAFT', latest, createdAt, updatedAt });
  });
  it('keeps valid program data usable when display timestamps are missing or invalid', async () => {
    await expect(
      loadTrainerProgram(
        cookie,
        id,
        origin,
        async () =>
          Response.json({ ...record, createdAt: '2026-02-30T10:00:00Z', updatedAt: null }),
        trainerId,
      ),
    ).resolves.toMatchObject({ kind: 'ready', createdAt: null, updatedAt: null });
  });
  it('rejects a well-formed foreign owner, even with a matching program and version', async () => {
    const send = vi.fn(async () => Response.json({ ...record, trainerId: latest.id }));
    expect(await loadTrainerProgram(cookie, id, origin, send, trainerId)).toEqual({
      kind: 'unavailable',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('uses the fresh capability UUID case-insensitively without a second identity GET', async () => {
    const send = vi.fn(async (input: RequestInfo | URL) => {
      expect(new Request(input).url).toBe(origin + '/v1/training-programs/' + id);
      return Response.json(record);
    });
    expect(
      await loadTrainerProgram(cookie, id, origin, send, trainerId.toUpperCase()),
    ).toMatchObject({ kind: 'ready', trainerId });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await loadTrainerProgram(cookie, id, origin, send, 'malformed')).toEqual({
      kind: 'unavailable',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('uses the uncached same-cookie identity on legacy capability responses', async () => {
    const urls: string[] = [];
    const send: typeof fetch = async (input) => {
      const request = new Request(input);
      const path = new URL(request.url).pathname;
      urls.push(path);
      expect(request.headers.get('cookie')).toBe(cookie);
      expect(request.cache).toBe('no-store');
      expect(request.redirect).toBe('error');
      if (path === '/v1/users/me')
        return Response.json({ message: 'Cannot GET /v1/users/me' }, { status: 404 });
      if (path === '/users/me') return Response.json({ id: trainerId });
      return Response.json(record);
    };
    expect(await loadTrainerProgram(cookie, id, origin, send)).toMatchObject({ kind: 'ready' });
    expect(urls).toEqual(['/v1/users/me', '/users/me', '/v1/training-programs/' + id]);
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'unavailable'],
    [429, 'unavailable'],
    [503, 'unavailable'],
  ] as const)('stops before loading program on legacy identity status %i', async (status, kind) => {
    const send = vi.fn(async (input: RequestInfo | URL) => {
      expect(new URL(new Request(input).url).pathname).toBe('/v1/users/me');
      return Response.json({ message: 'Account unavailable' }, { status });
    });
    expect(await loadTrainerProgram(cookie, id, origin, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
