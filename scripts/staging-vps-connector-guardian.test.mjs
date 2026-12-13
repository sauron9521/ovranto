import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'vitest';
import { createAdmissionCloudReaders } from './staging-vps-connector-guardian.mjs';

const review = { accountId: 'a'.repeat(32), tunnelId: '00000000-0000-4000-8000-000000000055' };
const token = 'synthetic-fixture-read-token';
const account = '/accounts/' + review.accountId;
const config = account + '/cfd_tunnel/' + review.tunnelId + '/configurations';
const apps = account + '/access/apps?page=1&per_page=50';
const response = () => new Response(JSON.stringify({ success: true, errors: [], result: [] }));

test('VPS admission shares a bounded read-only transport across Access and replica requests', async () => {
  const calls = [];
  const readers = createAdmissionCloudReaders(review, 1, token, {
    fetcher: async (url, options) => {
      calls.push({
        url,
        method: options.method,
        redirect: options.redirect,
        signal: options.signal,
      });
      return response();
    },
  });
  await readers.get(config);
  await readers.get(apps);
  assert.deepEqual(
    (await readers.observeReplicas(review.accountId, review.tunnelId)).activeConnectorIds,
    [],
  );
  assert.equal(calls.length, 3);
  assert.ok(
    calls.every(
      (c) => c.method === 'GET' && c.redirect === 'error' && c.signal instanceof AbortSignal,
    ),
  );
  await assert.rejects(
    readers.get(account + '/cfd_tunnel/00000000-0000-4000-8000-000000000099/configurations'),
  );
  await assert.rejects(
    readers.get('/accounts/' + 'b'.repeat(32) + '/access/apps?page=1&per_page=50'),
  );
  assert.equal(calls.length, 3);
  for (let i = 3; i < 20; i++) await readers.get(apps);
  await assert.rejects(readers.observeReplicas(review.accountId, review.tunnelId));
  assert.equal(calls.length, 20);
});

test('VPS admission rejects expired aggregate budget, excessive body and HTTP failures', async () => {
  const abort = new AbortController();
  abort.abort();
  let calls = 0;
  const expired = createAdmissionCloudReaders(review, 1, token, {
    deadline: abort.signal,
    fetcher: async () => {
      calls++;
      return response();
    },
  });
  await assert.rejects(expired.get(apps));
  assert.equal(calls, 0);
  for (const fetcher of [
    async () => new Response('x'.repeat(4 * 1024 * 1024 + 1)),
    async () => new Response('{}', { status: 403 }),
  ]) {
    const readers = createAdmissionCloudReaders(review, 1, token, { fetcher });
    await assert.rejects(readers.get(apps));
  }
});

test('VPS Guardian and Worker candidates remain explicitly blocked and manual', () => {
  for (const name of ['ovranto-vps-connector-guardian.service', 'ovranto-vps-connector.service']) {
    const unit = readFileSync(new URL('../infra/services/' + name, import.meta.url), 'utf8');
    assert.match(unit, /^ExecStartPre=\/usr\/bin\/false$/m);
    assert.match(unit, /^Restart=no$/m);
    assert.doesNotMatch(unit, /^\[Install\]|^Wants=/m);
  }
  const guardian = readFileSync(
    new URL('../infra/services/ovranto-vps-connector-guardian.service', import.meta.url),
    'utf8',
  );
  assert.match(guardian, /^ExecStart=.*staging-vps-connector-guardian[.]mjs run-local$/m);
  assert.match(guardian, /^RuntimeMaxSec=900$/m);
  assert.match(guardian, /^Requisite=ovranto-vps-private-edge.service docker.service$/m);
});

test('VPS Guardian CLI refuses untrusted checkout and arbitrary arguments', () => {
  for (const args of [['run-local'], ['run-local', '/tmp/approval'], ['start']]) {
    const result = spawnSync(
      process.execPath,
      ['scripts/staging-vps-connector-guardian.mjs', ...args],
      { encoding: 'utf8', timeout: 10000 },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'VPS Guardian session rejected; inspect state manually.\n');
  }
});
