import { describe, expect, it, vi } from 'vitest';
import {
  createDeletionIntake,
  type DeletionScope,
} from '@/features/app-settings/model/deletion-intake';

const receipt = {
  id: '11111111-1111-4111-8111-111111111111',
  status: 'REQUESTED',
  requestedAt: '2026-12-24T10:00:00.000Z',
};
const ok = (data: unknown) => ({ response: { status: 200 }, data });
const fail = (status: number) => ({ response: { status } });

function setup() {
  let current = true;
  let online = true;
  const get = vi.fn().mockResolvedValue(ok({ request: null }));
  const post = vi.fn().mockResolvedValue(ok({ request: receipt }));
  const publish = vi.fn();
  const scope: DeletionScope = {
    getScopedApi: () => ({ GET: get, POST: post }) as never,
    isCurrent: () => current,
    isOnline: () => online,
    publish,
  };
  return {
    flow: createDeletionIntake(scope),
    get,
    post,
    publish,
    expire: () => {
      current = false;
    },
    offline: () => {
      online = false;
    },
  };
}
describe('mobile deletion intake', () => {
  it('requires a live empty read and explicit confirmation; records a receipt once', async () => {
    const { flow, get, post, publish } = setup();
    await flow.submit('secret', true);
    expect(post).not.toHaveBeenCalled();
    await flow.read();
    await flow.submit('secret', false);
    await flow.submit('  ', true);
    expect(post).not.toHaveBeenCalled();
    await Promise.all([flow.submit('secret', true), flow.submit('secret', true)]);
    expect(get).toHaveBeenCalledExactlyOnceWith(
      '/v1/users/me/account-deletion-request',
      expect.objectContaining({ redirect: 'error' }),
    );
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/v1/users/me/account-deletion-request',
      expect.objectContaining({ body: { confirm: true, password: 'secret' }, redirect: 'error' }),
    );
    expect(publish).toHaveBeenLastCalledWith({ kind: 'ready', request: receipt });
    await flow.submit('secret', true);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('requires GET reconciliation after lost write, without replay', async () => {
    const { flow, get, post, publish } = setup();
    await flow.read();
    post.mockRejectedValueOnce(new Error('connection reset'));
    await flow.submit('secret', true);
    expect(publish).toHaveBeenLastCalledWith({ kind: 'unavailable' });
    await flow.submit('secret', true);
    expect(post).toHaveBeenCalledTimes(1);
    get.mockResolvedValueOnce(ok({ request: receipt }));
    await flow.read();
    expect(publish).toHaveBeenLastCalledWith({ kind: 'ready', request: receipt });
    await flow.submit('secret', true);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403, 429, 404, 500])(
    'never replays or downgrades POST when status is %s',
    async (code) => {
      const { flow, post, publish } = setup();
      await flow.read();
      post.mockResolvedValueOnce(fail(code));
      await flow.submit('secret', true);
      expect(publish).toHaveBeenLastCalledWith({
        kind:
          code === 401
            ? 'unauthenticated'
            : code === 403
              ? 'forbidden'
              : code === 429
                ? 'rateLimited'
                : 'unavailable',
      });
      await flow.submit('secret', true);
      expect(post).toHaveBeenCalledTimes(1);
    },
  );

  it('denies offline submission and stale account epochs', async () => {
    const { flow, post, publish, offline, expire } = setup();
    await flow.read();
    offline();
    await flow.submit('secret', true);
    expect(post).not.toHaveBeenCalled();
    expect(publish).toHaveBeenLastCalledWith({ kind: 'unavailable' });
    expire();
    await flow.read();
    await flow.submit('secret', true);
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { request: null },
    { request: { ...receipt, id: 'bad' } },
    { request: { ...receipt, status: 'DELETED' } },
  ])('rejects malformed or empty POST receipts', async (data) => {
    const { flow, post, publish } = setup();
    await flow.read();
    post.mockResolvedValueOnce(ok(data));
    await flow.submit('secret', true);
    expect(publish).toHaveBeenLastCalledWith({ kind: 'unavailable' });
  });

  it('aborts and ignores late receipt on focus loss', async () => {
    const { flow, post, publish } = setup();
    await flow.read();
    let finish!: (value: unknown) => void;
    post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const result = flow.submit('secret', true);
    const signal = post.mock.calls[0]![1].signal as AbortSignal;
    flow.close();
    expect(signal.aborted).toBe(true);
    finish(ok({ request: receipt }));
    await result;
    expect(publish).toHaveBeenLastCalledWith({ kind: 'loading' });
    await flow.read();
    expect(post).toHaveBeenCalledTimes(1);
  });
});
