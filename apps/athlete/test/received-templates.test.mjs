import { describe, it, expect, vi } from 'vitest';
import {
  parseReceivedTemplate,
  parseReceivedShares,
  receivedPage,
} from '../src/features/workouts/lib/received-template.ts';
import {
  loadReceivedShares,
  loadReceivedTemplate,
} from '../src/features/workouts/api/received-template-server.ts';
import {
  applyReceivedTemplate,
  applicationStorageKey,
  prepareApplicationKey,
} from '../src/features/workouts/api/apply-received-template.ts';
const uuid = (n) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const actor = uuid(1),
  share = uuid(2),
  trainer = uuid(3),
  rev = 'a'.repeat(64),
  key = uuid(4),
  workout = uuid(5);
const timestamp = '2026-12-06T10:00:00.000Z';
const receipt = {
  id: share,
  templateId: uuid(6),
  relationshipId: uuid(7),
  trainerId: trainer,
  athleteId: actor,
  revision: rev,
  grantedAt: timestamp,
  revokedAt: null,
  revokedById: null,
};
const set = {
  id: uuid(8),
  setNumber: 1,
  setType: 'WORKING',
  plannedReps: 8,
  plannedWeightKg: '62.5',
  plannedDurationSeconds: null,
  plannedDistanceMeters: null,
  restSeconds: 0,
  targetRpe: '8.5',
  targetRir: 0,
  notes: 'Pause',
};
const ex = {
  id: uuid(9),
  exerciseId: uuid(10),
  exerciseNameSnapshot: 'Bench',
  exerciseTypeSnapshot: 'STRENGTH',
  sortOrder: 0,
  notes: null,
  sets: [set],
};
const content = { shareId: share, revision: rev, title: 'Strength', notes: null, exercises: [ex] };
const page = (data) => ({
  data,
  meta: { total: data.length, skip: 0, take: 20, totalPages: data.length ? 1 : 0 },
});
const origin = 'https://api.internal.test',
  cookie = 'session=opaque';
describe('Received template projection', () => {
  it('preserves exact decimal strings and zeros while projecting only allowed fields', () => {
    expect(parseReceivedTemplate({ ...content, ownerId: trainer }, share)).toEqual(content);
  });
  it.each([
    { ...content, shareId: uuid(99) },
    { ...content, revision: 'bad' },
    { ...content, exercises: [] },
    { ...content, exercises: [{ ...ex, sortOrder: 1 }] },
    { ...content, exercises: [{ ...ex, sets: [] }] },
    { ...content, exercises: [{ ...ex, sets: [{ ...set, plannedWeightKg: 62.5 }] }] },
    { ...content, exercises: [{ ...ex, sets: [{ ...set, targetRpe: '8.55' }] }] },
    { ...content, exercises: [{ ...ex, sets: [{ ...set, id: ex.id }] }] },
  ])('rejects invalid or mismatched content %#', (candidate) =>
    expect(parseReceivedTemplate(candidate, share)).toBeNull(),
  );
  it('validates recipient scope, revocation metadata and pagination', () => {
    expect(parseReceivedShares(page([receipt]), actor, 1)).toEqual({
      data: [receipt],
      total: 1,
      totalPages: 1,
    });
    expect(parseReceivedShares(page([{ ...receipt, athleteId: uuid(99) }]), actor, 1)).toBeNull();
    expect(parseReceivedShares(page([receipt, receipt]), actor, 1)).toBeNull();
    expect(parseReceivedShares(page([{ ...receipt, revokedById: trainer }]), actor, 1)).toBeNull();
    expect(parseReceivedShares(page([receipt]), actor, 2)).toBeNull();
    expect(receivedPage(['2'])).toBe(1);
    expect(receivedPage('10001')).toBe(1);
    expect(receivedPage('2')).toBe(2);
  });
  it('loads scoped private reads with no cache or redirect', async () => {
    const send = vi
      .fn()
      .mockImplementationOnce(async () => Response.json(page([receipt])))
      .mockImplementationOnce(async () => Response.json(content));
    expect(await loadReceivedShares(cookie, actor, 1, origin, send)).toMatchObject({
      kind: 'ready',
      data: [receipt],
    });
    expect(await loadReceivedTemplate(cookie, share, origin, send)).toEqual({
      kind: 'ready',
      content,
    });
    expect(send.mock.calls.map(([url]) => url)).toEqual([
      origin + '/v1/template-shares?direction=received&page=1&limit=20',
      origin + '/v1/template-shares/' + share + '/content',
    ]);
    for (const [, init] of send.mock.calls)
      expect(init).toMatchObject({
        headers: { cookie, accept: 'application/json' },
        cache: 'no-store',
        redirect: 'error',
      });
  });
  it('never shows content after denial, or reads without cookies', async () => {
    const send = vi.fn().mockImplementation(async () => new Response(null, { status: 404 }));
    expect(await loadReceivedTemplate('', share, origin, send)).toEqual({
      kind: 'unauthenticated',
    });
    expect(await loadReceivedTemplate(cookie, 'bad', origin, send)).toEqual({ kind: 'not_found' });
    expect(send).not.toHaveBeenCalled();
    expect(await loadReceivedTemplate(cookie, share, origin, send)).toEqual({ kind: 'not_found' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
describe('Exact application intent', () => {
  const canonical = {
    id: workout,
    athleteId: actor,
    createdById: actor,
    programAssignmentId: null,
    programWorkoutId: null,
    status: 'PLANNED',
  };
  it('retains same random key across reads and isolates account/share/revision', () => {
    const map = new Map(),
      storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
    const path = applicationStorageKey(actor, share, rev);
    const first = prepareApplicationKey(storage, path);
    expect(prepareApplicationKey(storage, path)).toBe(first);
    expect(prepareApplicationKey(storage, applicationStorageKey(uuid(99), share, rev))).not.toBe(
      first,
    );
    expect(
      prepareApplicationKey(storage, applicationStorageKey(actor, share, 'b'.repeat(64))),
    ).not.toBe(first);
    expect(() =>
      prepareApplicationKey({ getItem: () => 'broken', setItem: vi.fn() }, path),
    ).toThrow();
  });
  it('uses exact same key/body for explicit replay and accepts current owned workout', async () => {
    const send = vi
      .fn()
      .mockImplementationOnce(async () => Response.json(canonical, { status: 201 }))
      .mockImplementationOnce(async () =>
        Response.json({ ...canonical, status: 'COMPLETED' }, { status: 201 }),
      );
    expect(await applyReceivedTemplate(actor, share, rev, key, send)).toEqual({
      kind: 'saved',
      id: workout,
    });
    expect(await applyReceivedTemplate(actor, share, rev, key, send)).toEqual({
      kind: 'saved',
      id: workout,
    });
    for (const [url, init] of send.mock.calls) {
      expect(url).toBe('/backend/v1/workouts/from-shared-template');
      expect(init).toMatchObject({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ shareId: share, expectedRevision: rev }),
      });
    }
  });
  it.each([
    { ...canonical, athleteId: trainer },
    { ...canonical, createdById: trainer },
    { ...canonical, programAssignmentId: uuid(99) },
    { ...canonical, id: 'bad' },
  ])('refuses inconsistent success %#', async (row) => {
    expect(
      await applyReceivedTemplate(actor, share, rev, key, async () =>
        Response.json(row, { status: 201 }),
      ),
    ).toEqual({ kind: 'uncertain' });
  });
  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ])('does not automatically retry %i', async (status, kind) => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status }));
    expect(await applyReceivedTemplate(actor, share, rev, key, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('reports lost response as uncertain', async () => {
    const send = vi.fn().mockRejectedValue(new Error('lost'));
    expect(await applyReceivedTemplate(actor, share, rev, key, send)).toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
