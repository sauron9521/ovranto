import { describe, expect, it } from 'vitest';

import {
  loadTrainerClientProgress,
  loadVerifiedTrainerClientProgress,
} from '../src/shared/api/trainer-client-progress';

const origin = 'https://trainer-api.internal.test';
const cookie = '__Host-sid=opaque';
const id = 'a1b2c3d4-e5f6-4738-9abc-1234567890ab';
const foreignId = 'abcdef12-3456-4789-abcd-0123456789ab';
const progress = {
  asOf: '2026-11-21T12:00:00.000Z',
  windowStart: '2026-10-22T12:00:00.000Z',
  activeProgramAssignments: 2,
  completedProgramWorkouts30d: 3,
};
const trainerId = 'a1b2c3d4-e5f6-4738-9abc-1234567890ac';
const athleteId = 'a1b2c3d4-e5f6-4738-9abc-1234567890ad';
const relation = {
  id,
  status: 'ACTIVE',
  trainerId,
  athleteId,
  trainer: { id: trainerId },
  athlete: { id: athleteId, email: 'owned@example.test', role: 'ATHLETE' },
};

function sendBoth(data: unknown = progress, info: unknown = relation) {
  const calls: Request[] = [];
  const send: typeof fetch = async (input) => {
    const request = new Request(input);
    calls.push(request);
    return Response.json(request.url.includes('/progress') ? data : info);
  };
  return { calls, send };
}

describe('Trainer individual client progress boundary', () => {
  it('never fetches without a cookie or for an invalid relationship UUID', async () => {
    let calls = 0;
    const send: typeof fetch = async () => {
      calls++;
      return Response.json(progress);
    };
    expect(await loadTrainerClientProgress('', id, origin, send)).toEqual({
      kind: 'unauthenticated',
    });
    for (const unsafe of ['', 'not-a-uuid', '../admin', foreignId + '/../../', '0'.repeat(300)]) {
      expect(await loadTrainerClientProgress(cookie, unsafe, origin, send)).toEqual({
        kind: 'not_found',
      });
    }
    expect(calls).toBe(0);
  });

  it('uses scoped typed reads, then fetches the matching ACTIVE relationship', async () => {
    const { calls, send } = sendBoth();
    expect(await loadTrainerClientProgress(cookie, id, origin, send)).toEqual({
      kind: 'ready',
      clientEmail: 'owned@example.test',
      trainerId,
      athleteId,
      ...progress,
    });
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0]!.url).pathname).toBe(
      '/v1/trainer-dashboard/clients/' + id + '/progress',
    );
    expect(new URL(calls[1]!.url).pathname).toBe('/v1/trainer-athletes/' + id);
    for (const r of calls) {
      expect(new URL(r.url).origin).toBe(origin);
      expect(r.headers.get('cookie')).toBe(cookie);
      expect(r.headers.get('authorization')).toBeNull();
      expect(r.credentials).toBe('omit');
      expect(r.cache).toBe('no-store');
      expect(r.redirect).toBe('error');
      expect(r.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('uses legacy routes on older servers and authorizes progress before reading identity', async () => {
    const paths: string[] = [];
    const load = await loadTrainerClientProgress(cookie, id, origin, async (input) => {
      const path = new URL(new Request(input).url).pathname;
      paths.push(path);
      if (path.startsWith('/v1/')) {
        return Response.json({ message: 'Cannot GET ' + path }, { status: 404 });
      }
      return Response.json(path.endsWith('/progress') ? progress : relation);
    });
    expect(load.kind).toBe('ready');
    expect(paths).toEqual([
      `/v1/trainer-dashboard/clients/${id}/progress`,
      `/trainer-dashboard/clients/${id}/progress`,
      `/v1/trainer-athletes/${id}`,
      `/trainer-athletes/${id}`,
    ]);
  });

  it('renders actual zero metrics distinctly from unavailable', async () => {
    const zeros = { ...progress, activeProgramAssignments: 0, completedProgramWorkouts30d: 0 };
    expect(await loadTrainerClientProgress(cookie, id, origin, sendBoth(zeros).send)).toEqual({
      kind: 'ready',
      clientEmail: 'owned@example.test',
      trainerId,
      athleteId,
      ...zeros,
    });
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [429, 'unavailable'],
    [500, 'unavailable'],
  ] as const)('stops before contact lookup when progress is HTTP %i', async (status, kind) => {
    let calls = 0;
    expect(
      await loadTrainerClientProgress(cookie, id, origin, async () => {
        calls++;
        return new Response(null, { status });
      }),
    ).toEqual({ kind });
    expect(calls).toBe(1);
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [500, 'unavailable'],
  ] as const)('hides progress if client lookup is HTTP %i', async (status, kind) => {
    let calls = 0;
    expect(
      await loadTrainerClientProgress(cookie, id, origin, async () => {
        calls++;
        return calls === 1 ? Response.json(progress) : new Response(null, { status });
      }),
    ).toEqual({ kind });
    expect(calls).toBe(2);
  });

  it('hides stale, mismatched and historically redacted relationship metadata', async () => {
    const bad = [
      { ...relation, status: 'TERMINATED' },
      { ...relation, status: 'PENDING' },
      { ...relation, id: foreignId },
      { ...relation, athlete: { id: athleteId } },
      { ...relation, athleteId: foreignId },
      { ...relation, trainerId: foreignId },
      { ...relation, trainer: { id: foreignId } },
      { ...relation, athlete: { ...relation.athlete, id: foreignId } },
      { ...relation, athlete: { id: athleteId, email: 'invalid-email' } },
    ];
    for (const item of bad) {
      expect(
        await loadTrainerClientProgress(cookie, id, origin, sendBoth(progress, item).send),
      ).toEqual({
        kind: 'not_found',
      });
    }
  });

  it('rejects implausible counts or dates before requesting identity data', async () => {
    const bad = [
      { ...progress, activeProgramAssignments: -1 },
      { ...progress, activeProgramAssignments: '2' },
      { ...progress, completedProgramWorkouts30d: 2.5 },
      { ...progress, completedProgramWorkouts30d: Number.MAX_SAFE_INTEGER + 1 },
      { ...progress, windowStart: progress.asOf },
      { ...progress, asOf: '2026-11-21T12:00:00', windowStart: '2026-10-22T12:00:00' },
      { ...progress, asOf: '2026-02-30T12:00:00Z', windowStart: '2026-01-31T12:00:00Z' },
      { ...progress, windowStart: '2026-10-23T12:00:00.000Z' },
      { ...progress, asOf: 'invalid' },
      { asOf: progress.asOf },
    ];
    for (const item of bad) {
      const { calls, send } = sendBoth(item);
      expect(await loadTrainerClientProgress(cookie, id, origin, send)).toEqual({
        kind: 'unavailable',
      });
      expect(calls).toHaveLength(1);
    }
  });

  it('rejects an untrusted origin without sending a session cookie', async () => {
    let calls = 0;
    expect(
      await loadTrainerClientProgress(cookie, id, 'https://user:password@evil.test', async () => {
        calls++;
        return Response.json(progress);
      }),
    ).toEqual({ kind: 'unavailable' });
    expect(calls).toBe(0);
  });

  it('never exposes partial contact data on redirect, JSON parse or transport failures', async () => {
    for (const send of [
      async () => new Response(null, { status: 302, headers: { location: 'https://evil.test' } }),
      async () => new Response('{invalid', { status: 200 }),
      async () => {
        throw new Error('private request failed');
      },
    ]) {
      expect(await loadTrainerClientProgress(cookie, id, origin, send)).toEqual({
        kind: 'unavailable',
      });
    }
  });
});

describe('Trainer client detail independent identity fence', () => {
  function detailFixture(account: unknown = { id: trainerId }, info: unknown = relation) {
    const calls: string[] = [];
    const send: typeof fetch = async (input) => {
      const req = new Request(input);
      const path = new URL(req.url).pathname;
      calls.push(path);
      expect(req.headers.get('cookie')).toBe(cookie);
      expect(req.cache).toBe('no-store');
      expect(req.redirect).toBe('error');
      if (path === '/v1/users/me') {
        return account instanceof Response ? account : Response.json(account);
      }
      return Response.json(path.endsWith('/progress') ? progress : info);
    };
    return { calls, send };
  }

  it('reads the independent account once before the progress and contact reads', async () => {
    const { calls, send } = detailFixture({ id: trainerId.toUpperCase() });
    expect(await loadVerifiedTrainerClientProgress(cookie, id, origin, send)).toEqual({
      kind: 'ready',
      clientEmail: relation.athlete.email,
      trainerId,
      athleteId,
      ...progress,
    });
    expect(calls).toEqual([
      '/v1/users/me',
      '/v1/trainer-dashboard/clients/' + id + '/progress',
      '/v1/trainer-athletes/' + id,
    ]);
  });

  it('uses the same-render capability identity without another /me request', async () => {
    const { calls, send } = detailFixture();
    expect(
      await loadVerifiedTrainerClientProgress(cookie, id, origin, send, trainerId.toUpperCase()),
    ).toMatchObject({ kind: 'ready', trainerId });
    expect(calls).toEqual([
      '/v1/trainer-dashboard/clients/' + id + '/progress',
      '/v1/trainer-athletes/' + id,
    ]);
  });

  it('rejects a foreign or malformed capability identity without a /me fallback', async () => {
    const { calls, send } = detailFixture();
    expect(await loadVerifiedTrainerClientProgress(cookie, id, origin, send, foreignId)).toEqual({
      kind: 'unavailable',
    });
    expect(calls).toHaveLength(2);
    expect(await loadVerifiedTrainerClientProgress(cookie, id, origin, send, 'invalid')).toEqual({
      kind: 'unavailable',
    });
    expect(calls).toHaveLength(2);
  });

  it('hides a self-consistent collaboration returned for a different trainer', async () => {
    const { calls, send } = detailFixture({ id: foreignId });
    expect(await loadVerifiedTrainerClientProgress(cookie, id, origin, send)).toEqual({
      kind: 'unavailable',
    });
    expect(calls).toHaveLength(3);
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'unavailable'],
    [429, 'unavailable'],
    [503, 'unavailable'],
  ] as const)(
    'does not load private projections when identity returns HTTP %i',
    async (status, kind) => {
      const { calls, send } = detailFixture(
        Response.json({ message: 'Account not found' }, { status }),
      );
      expect(await loadVerifiedTrainerClientProgress(cookie, id, origin, send)).toEqual({ kind });
      expect(calls).toEqual(['/v1/users/me']);
    },
  );

  it('rejects malformed identity without reading progress or contact', async () => {
    const { calls, send } = detailFixture({ id: 'invalid' });
    expect(await loadVerifiedTrainerClientProgress(cookie, id, origin, send)).toEqual({
      kind: 'unavailable',
    });
    expect(calls).toEqual(['/v1/users/me']);
  });

  it('only falls back on an explicit missing versioned identity route', async () => {
    const { calls, send } = detailFixture();
    const compat: typeof fetch = async (input) => {
      const path = new URL(new Request(input).url).pathname;
      if (path === '/v1/users/me') {
        calls.push(path);
        return Response.json({ message: 'Cannot GET /v1/users/me' }, { status: 404 });
      }
      if (path === '/users/me') {
        calls.push(path);
        return Response.json({ id: trainerId });
      }
      return send(input);
    };
    expect((await loadVerifiedTrainerClientProgress(cookie, id, origin, compat)).kind).toBe(
      'ready',
    );
    expect(calls).toEqual([
      '/v1/users/me',
      '/users/me',
      '/v1/trainer-dashboard/clients/' + id + '/progress',
      '/v1/trainer-athletes/' + id,
    ]);
  });

  it('does not use a prior verified identity after a subsequent 429', async () => {
    const { calls, send } = detailFixture();
    let accountReads = 0;
    const limited: typeof fetch = async (input) => {
      if (new URL(new Request(input).url).pathname === '/v1/users/me' && ++accountReads > 1) {
        return Response.json({}, { status: 429 });
      }
      return send(input);
    };
    expect((await loadVerifiedTrainerClientProgress(cookie, id, origin, limited)).kind).toBe(
      'ready',
    );
    expect(await loadVerifiedTrainerClientProgress(cookie, id, origin, limited)).toEqual({
      kind: 'unavailable',
    });
    expect(accountReads).toBe(2);
    expect(calls).toHaveLength(3);
  });
});
