import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { accountQueryKeys, createMobileQueryClient } from '@/shared/api/query-client';
import type { createMobileApi } from '@/shared/api/client';
import {
  captureTemplateScope,
  readReceivedShares,
  readReceivedTemplate,
  createTemplateAttempts,
} from '@/features/workouts/model/received-template-api';
import { parseReceivedTemplate } from '@/features/workouts/lib/received-template';
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const owner = uuid(1),
  shareId = uuid(2),
  trainer = uuid(3),
  revision = 'a'.repeat(64),
  key = uuid(4),
  workout = uuid(5);
const stamp = '2026-12-07T09:00:00.000Z';
const receipt = {
  id: shareId,
  templateId: uuid(6),
  relationshipId: uuid(7),
  trainerId: trainer,
  athleteId: owner,
  revision,
  grantedAt: stamp,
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
const content = { shareId, revision, title: 'Strength', notes: null, exercises: [ex] };
const page = (data: unknown[]) => ({
  data,
  meta: { total: data.length, skip: 0, take: 20, totalPages: data.length ? 1 : 0 },
});
const response = (status: number, data?: unknown) => ({ response: { status }, data });
const canonical = {
  id: workout,
  athleteId: owner,
  createdById: owner,
  status: 'PLANNED',
  programAssignmentId: null,
  programWorkoutId: null,
};
const clients: ReturnType<typeof createMobileQueryClient>[] = [];
function harness() {
  const client = createMobileQueryClient();
  clients.push(client);
  client.setQueryData(accountQueryKeys.me(owner), { id: owner });
  const get = vi.fn(),
    post = vi.fn(),
    signOut = vi.fn(async () => undefined);
  const scope = captureTemplateScope(client, owner, {
    getScopedApi: (current) =>
      current()
        ? ({ GET: get, POST: post } as unknown as ReturnType<typeof createMobileApi>)
        : null,
    signOut,
  });
  return {
    client,
    get,
    post,
    signOut,
    scope,
    attempts: createTemplateAttempts(),
    makeKey: vi.fn(() => key),
    signal: new AbortController().signal,
  };
}
beforeEach(() => {
  focusManager.setFocused(true);
  onlineManager.setOnline(true);
});
afterEach(() => {
  clients.splice(0).forEach((c) => c.clear());
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});
describe('Mobile received template scope', () => {
  it('reads exact versioned received page and reviewed content', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(response(200, page([receipt])))
      .mockResolvedValueOnce(response(200, content));
    expect(await readReceivedShares(h.scope, 1, h.signal)).toEqual({
      data: [receipt],
      total: 1,
      totalPages: 1,
    });
    expect(await readReceivedTemplate(h.scope, shareId, h.signal)).toEqual(content);
    expect(h.get.mock.calls).toEqual([
      [
        '/v1/template-shares',
        { params: { query: { direction: 'received', page: 1, limit: 20 } }, signal: h.signal },
      ],
      ['/v1/template-shares/{id}/content', { params: { path: { id: shareId } }, signal: h.signal }],
    ]);
  });
  it('rejects foreign receipt, wrong detail, invalid page and malformed prescription', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(response(200, page([{ ...receipt, athleteId: trainer }])))
      .mockResolvedValueOnce(response(200, { ...content, shareId: trainer }));
    await expect(readReceivedShares(h.scope, 1, h.signal)).rejects.toThrow();
    await expect(readReceivedTemplate(h.scope, shareId, h.signal)).rejects.toThrow();
    await expect(readReceivedShares(h.scope, 10001, h.signal)).rejects.toThrow();
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(
      parseReceivedTemplate({ ...content, exercises: [{ ...ex, sets: [] }] }, shareId),
    ).toBeNull();
    expect(
      parseReceivedTemplate(
        { ...content, exercises: [{ ...ex, sets: [{ ...set, plannedWeightKg: 62.5 }] }] },
        shareId,
      ),
    ).toBeNull();
  });
  it('withholds inconsistent received history without a second request or sign-out', async () => {
    const h = harness();
    h.get.mockResolvedValueOnce(response(200, page([receipt, { ...receipt, id: uuid(99) }])));
    await expect(readReceivedShares(h.scope, 1, h.signal)).rejects.toThrow('Invalid share page');
    expect(h.get).toHaveBeenCalledTimes(1);
    expect(h.signOut).not.toHaveBeenCalled();
  });
  it('never falls back after 404 and signs out only on current 401', async () => {
    const h = harness();
    h.get
      .mockResolvedValueOnce(response(404))
      .mockResolvedValueOnce(response(403))
      .mockResolvedValueOnce(response(401));
    for (let i = 0; i < 3; i++)
      await expect(readReceivedTemplate(h.scope, shareId, h.signal)).rejects.toThrow();
    expect(h.get).toHaveBeenCalledTimes(3);
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });
  it('rejects late read after epoch replacement without signing out newer session', async () => {
    const h = harness();
    h.get.mockImplementationOnce(async () => {
      h.client.clear();
      h.client.setQueryData(accountQueryKeys.me(owner), { id: owner });
      return response(401);
    });
    await expect(readReceivedTemplate(h.scope, shareId, h.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(h.signOut).not.toHaveBeenCalled();
  });
});
describe('Mobile application attempts', () => {
  it('retains exact key after lost response, clears only confirmed success', async () => {
    const h = harness();
    h.post.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(response(201, canonical));
    expect(await h.attempts.apply(h.scope, shareId, revision, h.makeKey)).toEqual({
      kind: 'uncertain',
    });
    expect(await h.attempts.apply(h.scope, shareId, revision, h.makeKey)).toEqual({
      kind: 'saved',
      id: workout,
    });
    expect(h.post.mock.calls).toEqual(
      Array(2).fill([
        '/v1/workouts/from-shared-template',
        {
          body: { shareId, expectedRevision: revision },
          params: { header: { 'Idempotency-Key': key } },
        },
      ]),
    );
    expect(h.makeKey).toHaveBeenCalledTimes(1);
    h.post.mockResolvedValueOnce(response(201, canonical));
    await h.attempts.apply(h.scope, shareId, revision, h.makeKey);
    expect(h.makeKey).toHaveBeenCalledTimes(2);
  });
  it('blocks concurrent duplicate intents', async () => {
    const h = harness();
    let resolve!: (value: unknown) => void;
    h.post.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const first = h.attempts.apply(h.scope, shareId, revision, h.makeKey);
    expect(await h.attempts.apply(h.scope, shareId, revision, h.makeKey)).toEqual({
      kind: 'uncertain',
    });
    expect(h.post).toHaveBeenCalledTimes(1);
    resolve(response(201, canonical));
    expect(await first).toEqual({ kind: 'saved', id: workout });
  });
  it('sends nothing offline or after session loss', async () => {
    const h = harness();
    onlineManager.setOnline(false);
    expect(await h.attempts.apply(h.scope, shareId, revision, h.makeKey)).toEqual({
      kind: 'offline',
    });
    onlineManager.setOnline(true);
    h.client.clear();
    expect(await h.attempts.apply(h.scope, shareId, revision, h.makeKey)).toEqual({
      kind: 'session_changed',
    });
    expect(h.post).not.toHaveBeenCalled();
    expect(h.makeKey).not.toHaveBeenCalled();
  });
  it('discards late success after scope changes and retains attempt key', async () => {
    const h = harness();
    h.post.mockImplementationOnce(async () => {
      h.client.clear();
      return response(201, canonical);
    });
    expect(await h.attempts.apply(h.scope, shareId, revision, h.makeKey)).toEqual({
      kind: 'session_changed',
    });
    expect(h.post).toHaveBeenCalledTimes(1);
  });
  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ] as const)('never retries status %i', async (status, kind) => {
    const h = harness();
    h.post.mockResolvedValue(response(status));
    expect(await h.attempts.apply(h.scope, shareId, revision, h.makeKey)).toEqual({ kind });
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.signOut).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  });
  it('rejects inconsistent owned result and invalid identifiers', async () => {
    const h = harness();
    h.post.mockResolvedValueOnce(response(201, { ...canonical, athleteId: trainer }));
    expect(await h.attempts.apply(h.scope, shareId, revision, h.makeKey)).toEqual({
      kind: 'uncertain',
    });
    expect(await h.attempts.apply(h.scope, 'bad', revision, h.makeKey)).toEqual({
      kind: 'invalid',
    });
    expect(h.post).toHaveBeenCalledTimes(1);
  });
});
