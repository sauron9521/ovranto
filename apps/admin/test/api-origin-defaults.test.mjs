import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import config from '../next.config.ts';
import { readAdminSession } from '../src/shared/api/admin-session.ts';
import { readAdminHealth } from '../src/shared/api/admin-health.ts';
import { readAdminDirectory } from '../src/shared/api/admin-directory.ts';
import { readAdminUserDetail } from '../src/shared/api/admin-user-detail.ts';

test('canonical and legacy origins drive rewrite and server-side Admin requests', async () => {
  try {
    for (const [canonical, legacy] of [
      ['https://api.test', undefined],
      [undefined, 'https://api.test'],
    ]) {
      vi.stubEnv('OVRANTO_API_INTERNAL_URL', canonical);
      vi.stubEnv('GYM_API_INTERNAL_URL', legacy);
      assert.deepEqual(await config.rewrites(), [
        { source: '/backend/:path*', destination: 'https://api.test/:path*' },
      ]);
      const send = vi.fn(async (url, init) => {
        assert.equal(url, 'https://api.test/v1/auth/admin-session');
        assert.equal(init.headers.cookie, 'sid=fixture');
        return new Response(null, { status: 401 });
      });
      assert.deepEqual(await readAdminSession('sid=fixture', undefined, send), {
        kind: 'unauthenticated',
      });
      assert.equal(send.mock.calls.length, 1);
    }
    vi.stubEnv('OVRANTO_API_INTERNAL_URL', 'https://wrong.test');
    const send = vi.fn();
    await assert.rejects(config.rewrites(), /disagree/);
    assert.deepEqual(await readAdminSession('sid=fixture', undefined, send), {
      kind: 'unavailable',
    });
    assert.equal(await readAdminHealth(undefined, send), 'unknown');
    assert.deepEqual(await readAdminDirectory('sid=fixture', { page: 1 }, undefined, send), {
      kind: 'unavailable',
    });
    assert.deepEqual(
      await readAdminUserDetail(
        'sid=fixture',
        '11111111-1111-4111-8111-111111111111',
        undefined,
        send,
      ),
      { kind: 'unavailable' },
    );
    assert.equal(send.mock.calls.length, 0);
  } finally {
    vi.unstubAllEnvs();
  }
});
