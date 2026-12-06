import assert from 'node:assert/strict';
import { test } from 'vitest';
import { offlineProbeArgs, probePaths } from './staging-vm-connector-probe.mjs';
import { homeRoutes } from './staging-home-tunnel.mjs';
test('only five known hosts and fixed paths can be probed in AF_UNIX-only sandbox', () => {
  assert.deepEqual(Object.keys(probePaths), Object.keys(homeRoutes));
  for (const [host, path] of Object.entries(probePaths)) {
    const a = offlineProbeArgs(host, path);
    for (const expected of [
      '--property=User=ovranto-tunnel',
      '--property=RestrictAddressFamilies=AF_UNIX',
      '--property=IPAddressDeny=any',
      '--property=CapabilityBoundingSet=',
      '--cacert',
      '--unix-socket',
      '--proto',
      '=https',
    ])
      assert.ok(a.includes(expected));
    assert.equal(a.at(-1), 'https://' + host + path);
    assert.ok(!a.includes('-k') && !a.includes('--insecure'));
    assert.equal(
      offlineProbeArgs(host, '/internal/metrics').at(-1),
      'https://' + host + '/internal/metrics',
    );
  }
  assert.throws(() => offlineProbeArgs('ovranto.com', '/uk'));
  assert.throws(() => offlineProbeArgs('api-staging.ovranto.com', '/auth/login'));
});
