import assert from 'node:assert/strict';
import { test } from 'vitest';
import { pullFixtureImage } from './ci-fixture-image-pull.mjs';

const image = 'postgres:17-alpine@sha256:' + 'a'.repeat(64);
const networkError = (status = 504) => ({
  stderr:
    'failed to authorize: failed to fetch oauth token: unexpected status from POST request to https://auth.docker.io/token: ' +
    status +
    ' Gateway Timeout',
});
function fixture(failures = []) {
  const calls = [];
  const delays = [];
  const logs = [];
  const docker = (...args) => {
    calls.push(args);
    const failure = failures.shift();
    if (failure) throw failure;
    return '';
  };
  return {
    calls,
    delays,
    logs,
    options: {
      docker,
      sleep: async (ms) => {
        delays.push(ms);
      },
      log: (message) => logs.push(message),
    },
  };
}

test('retries observed registry 504 and 500 without changing the digest', async () => {
  const f = fixture([networkError(504), networkError(500)]);
  await pullFixtureImage(image, f.options);
  assert.deepEqual(
    f.calls,
    Array.from({ length: 3 }, () => ['pull', image]),
  );
  assert.deepEqual(f.delays, [2000, 5000]);
});

test('exhausted network failures remain fatal with bounded delays and sanitized output', async () => {
  const f = fixture(
    Array.from({ length: 4 }, () => ({
      ...networkError(),
      stderr: networkError().stderr + ' token=synthetic-secret',
    })),
  );
  await assert.rejects(pullFixtureImage(image, f.options), /retries exhausted/);
  assert.equal(f.calls.length, 4);
  assert.deepEqual(f.delays, [2000, 5000, 10000]);
  assert.equal(f.logs.length, 4);
  assert.ok(f.logs.every((s) => !s.includes('synthetic-secret') && !s.includes('auth.docker.io')));
});

test.each([
  'unauthorized: authentication required',
  'manifest unknown',
  'unexpected status from POST request to https://auth.docker.io/token: 401 Unauthorized',
  'too many requests: 429',
  'permission denied',
])('permanent failure is fatal without retries: %s', async (stderr) => {
  const f = fixture([{ stderr }]);
  await assert.rejects(pullFixtureImage(image, f.options), /non-retryable/);
  assert.deepEqual(f.calls, [['pull', image]]);
  assert.deepEqual(f.delays, []);
});

test('rejects mutable images and unsupported platforms before invoking Docker', async () => {
  const f = fixture();
  for (const ref of ['postgres:17', 'https://user:pass@registry/image', 'postgres@sha256:wrong']) {
    await assert.rejects(pullFixtureImage(ref, f.options), /pinned digest/);
  }
  await assert.rejects(
    pullFixtureImage(image, { ...f.options, platform: 'linux/arm64' }),
    /Unsupported/,
  );
  assert.deepEqual(f.calls, []);
});

test('reuses an exact local digest when explicitly permitted and pulls only if missing', async () => {
  const present = fixture();
  await pullFixtureImage(image, { ...present.options, reuseLocal: true });
  assert.deepEqual(present.calls, [['image', 'inspect', image]]);
  const missing = fixture([{ stderr: 'no such image' }, networkError()]);
  await pullFixtureImage(image, { ...missing.options, reuseLocal: true });
  assert.deepEqual(missing.calls, [
    ['image', 'inspect', image],
    ['pull', image],
    ['pull', image],
  ]);
});

test('retains explicitly selected platform across retries and retries timeouts', async () => {
  const f = fixture([{ code: 'ETIMEDOUT' }, { stderr: 'TLS handshake timeout' }]);
  await pullFixtureImage(image, { ...f.options, platform: 'linux/amd64' });
  assert.deepEqual(
    f.calls,
    Array.from({ length: 3 }, () => ['pull', '--platform', 'linux/amd64', image]),
  );
});
