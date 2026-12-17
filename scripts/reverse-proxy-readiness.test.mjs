import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'vitest';
import {
  PROXY_READY_TIMEOUT_MS,
  probeTlsHosts,
  waitForProxyReadiness,
} from './reverse-proxy-readiness.mjs';

const clock = () => {
  let elapsed = 0;
  return {
    now: () => elapsed,
    pause: async (ms) => {
      elapsed += ms;
    },
  };
};

test('readiness permits the observed 60-second initial certificate retry', async () => {
  const time = clock();
  let attempts = 0;
  await waitForProxyReadiness(() => {
    attempts++;
    if (time.now() < 60_000) throw new Error('initial issuance retry');
  }, time);
  assert.equal(time.now(), 60_000);
  assert.equal(attempts, 61);
});

test('readiness fails closed at its fixed deadline and preserves the last error', async () => {
  const time = clock();
  const error = new Error('second host still unavailable');
  let attempts = 0;
  await assert.rejects(
    waitForProxyReadiness(() => {
      attempts++;
      throw error;
    }, time),
    (failure) =>
      failure.message === `Proxy did not start within ${PROXY_READY_TIMEOUT_MS} ms` &&
      failure.cause === error,
  );
  assert.equal(time.now(), PROXY_READY_TIMEOUT_MS);
  assert.equal(attempts, PROXY_READY_TIMEOUT_MS / 1000);
});

test('every TLS host must be ready with the local CA and matching SNI/Host', async () => {
  const hosts = ['first.example.test', 'second.example.test', 'third.example.test'];
  const ca = Buffer.from('fixture CA');
  const seen = [];
  const request = (options, onResponse) => {
    seen.push(options);
    const req = new EventEmitter();
    queueMicrotask(() => {
      if (options.servername === hosts[1]) req.emit('error', new Error('certificate unavailable'));
      else onResponse({ statusCode: 200, resume() {} });
    });
    return req;
  };
  await assert.rejects(
    probeTlsHosts(hosts, ca, { request }),
    /second\.example\.test: Error: certificate unavailable/,
  );
  assert.deepEqual(
    seen.map((options) => options.servername),
    hosts,
  );
  for (const options of seen) {
    assert.equal(options.hostname, '127.0.0.1');
    assert.equal(options.port, 443);
    assert.equal(options.headers.host, options.servername);
    assert.equal(options.ca, ca);
    assert.equal(options.rejectUnauthorized, true);
    assert.ok(options.signal instanceof AbortSignal);
  }
});

test('non-200 host readiness is rejected; all successful hosts pass', async () => {
  const hosts = ['first.example.test', 'second.example.test'];
  const request = (status) => (_options, onResponse) => {
    const req = new EventEmitter();
    queueMicrotask(() => onResponse({ statusCode: status, resume() {} }));
    return req;
  };
  await assert.rejects(
    probeTlsHosts(hosts, Buffer.alloc(0), { request: request(503) }),
    /HTTP 503/,
  );
  await probeTlsHosts(hosts, Buffer.alloc(0), { request: request(200) });
});
