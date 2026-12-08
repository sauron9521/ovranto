import { describe, expect, it, vi } from 'vitest';
import {
  isChangedTemplateOrder,
  sendTemplateLifecycle,
  sendTemplateOrder,
} from '@ovranto/api-client/template-lifecycle';

const root = '/backend/v1/workout-templates';
const id = '123e4567-e89b-42d3-a456-000000000001';
const revision = 'a'.repeat(64);
const folderId = '123e4567-e89b-42d3-a456-000000000002';

describe('same-origin template lifecycle transport', () => {
  it.each([
    [
      { kind: 'clone', title: 'Copy', folderId },
      '/clone',
      'POST',
      201,
      { expectedRevision: revision, folderId, title: 'Copy' },
    ],
    [
      { kind: 'move', folderId: null },
      '/move',
      'PATCH',
      200,
      { expectedRevision: revision, folderId: null },
    ],
    [{ kind: 'archive' }, '?expectedRevision=' + revision, 'DELETE', 200, undefined],
  ])('sends one exact versioned request for %j', async (intent, suffix, method, status, body) => {
    const send = vi.fn().mockResolvedValue(Response.json({ template: { id } }, { status }));
    expect(await sendTemplateLifecycle(send, id, revision, intent)).toEqual({
      kind: 'response',
      payload: { template: { id } },
    });
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe(root + '/' + id + suffix);
    expect(init).toMatchObject({
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { accept: 'application/json' },
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.body).toBe(body === undefined ? undefined : JSON.stringify(body));
    expect(init.headers['content-type']).toBe(body === undefined ? undefined : 'application/json');
  });

  it.each([
    [400, 'invalid'],
    [413, 'invalid'],
    [422, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
    [200, 'uncertain'],
    [204, 'uncertain'],
  ])('maps %i without retry or accepting wrong success status', async (status, kind) => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status }));
    expect(
      await sendTemplateLifecycle(send, id, revision, { kind: 'clone', title: 'Copy', folderId }),
    ).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('treats malformed success and lost response as uncertain', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(new Response('bad json', { status: 200 }))
      .mockRejectedValueOnce(new Error('lost'));
    for (let i = 0; i < 2; i++) {
      expect(await sendTemplateLifecycle(send, id, revision, { kind: 'archive' })).toEqual({
        kind: 'uncertain',
      });
    }
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('sends full expected ordering without a content revision', async () => {
    const body = { folderId, expectedIds: [id, folderId], templateIds: [folderId, id] };
    const send = vi.fn().mockResolvedValue(Response.json({ data: [] }));
    expect(await sendTemplateOrder(send, body)).toEqual({
      kind: 'response',
      payload: { data: [] },
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      root + '/reorder',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify(body) }),
    );
  });
});

describe('complete changed order', () => {
  it('accepts only a distinct full permutation of at most 100 rows', () => {
    expect(isChangedTemplateOrder([id, folderId], [folderId, id])).toBe(true);
    for (const [before, after] of [
      [[], []],
      [[id], [id]],
      [
        [id, folderId],
        [id, folderId],
      ],
      [[id, folderId], [folderId]],
      [
        [id, folderId],
        [id, id],
      ],
      [
        [id, folderId],
        [folderId, 'other'],
      ],
      [
        [revision, revision.toUpperCase()],
        [revision.toUpperCase(), revision],
      ],
    ]) {
      expect(isChangedTemplateOrder(before, after)).toBe(false);
    }
    const many = Array.from({ length: 101 }, (_, i) => String(i));
    expect(isChangedTemplateOrder(many, [...many].reverse())).toBe(false);
    const bounded = many.slice(0, 100);
    expect(isChangedTemplateOrder(bounded, [...bounded].reverse())).toBe(true);
  });
});
