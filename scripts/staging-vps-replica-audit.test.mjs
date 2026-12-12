import assert from 'node:assert/strict';
import { test } from 'vitest';
import { projectReplicaInventory, createVpsReplicaReader } from './staging-vps-replica-audit.mjs';
import { validateVpsReplicaInventory } from './staging-vps-edge-policy.mjs';

const accountId = 'a'.repeat(32);
const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const tunnelId = uuid(1);
const configurationVersion = 7;
const review = { accountId, tunnelId };
const replica = (n, connectionIds) => ({
  id: uuid(n),
  config_version: configurationVersion,
  conns: connectionIds.map((id) => ({
    id: uuid(id),
    uuid: uuid(id),
    client_id: uuid(n),
    is_pending_reconnect: false,
  })),
});
const payload = (result) => ({ success: true, errors: [], result });
const project = (body) => projectReplicaInventory(body, accountId, tunnelId, configurationVersion);

test('dedicated inventory distinguishes connectors from their multiple edge connections', () => {
  const empty = project(payload([]));
  validateVpsReplicaInventory(empty, review, 'launch');
  const one = project(payload([replica(2, [10, 11, 12, 13])]));
  assert.deepEqual(one.activeConnectorIds, [uuid(2)]);
  validateVpsReplicaInventory(one, review, 'monitor', uuid(2));
  assert.throws(() => validateVpsReplicaInventory(one, review, 'launch'));
  const two = project(payload([replica(3, [20]), replica(2, [10, 11])]));
  assert.deepEqual(two.activeConnectorIds, [uuid(2), uuid(3)]);
  assert.throws(() => validateVpsReplicaInventory(two, review, 'monitor', uuid(2)));
});

test('replica projection rejects incomplete inventory, drift, duplicates and ambiguous state', () => {
  for (const mutate of [
    (p) => {
      p.success = false;
    },
    (p) => {
      p.errors = [{ code: 1 }];
    },
    (p) => {
      p.result = null;
    },
    (p) => {
      p.result_info = { page: 1, count: 1, total_count: 2, per_page: 1 };
    },
    (p) => {
      p.result_info = { page: 2, count: 1, total_count: 1, per_page: 1 };
    },
    (p) => {
      p.result[0].config_version = 6;
    },
    (p) => {
      delete p.result[0].conns;
    },
    (p) => {
      p.result[0].conns = [];
    },
    (p) => {
      p.result[0].conns[0].client_id = uuid(3);
    },
    (p) => {
      p.result[0].conns[0].is_pending_reconnect = true;
    },
    (p) => {
      p.result[0].conns[0].uuid = uuid(99);
    },
    (p) => {
      p.result[0].conns.push(p.result[0].conns[0]);
    },
    (p) => {
      p.result.push(p.result[0]);
    },
    (p) => {
      p.result.push(replica(3, [10]));
    },
  ]) {
    const p = payload([replica(2, [10])]);
    mutate(p);
    assert.throws(() => project(p));
  }
  assert.deepEqual(
    project({ ...payload([]), result_info: { page: 1, count: 0, total_count: 0, per_page: 20 } })
      .activeConnectorIds,
    [],
  );
});

test('reader allows only the reviewed account and tunnel GET without redirects or secret disclosure', async () => {
  const calls = [];
  const token = 'synthetic-fixture-token-only';
  const read = createVpsReplicaReader(
    { accountId, tunnelId, configurationVersion },
    token,
    async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify(payload([])));
    },
  );
  const result = await read(accountId, tunnelId);
  assert.deepEqual(result, { accountId, tunnelId, complete: true, activeConnectorIds: [] });
  assert.equal(
    calls[0].url,
    'https://api.cloudflare.com/client/v4/accounts/' +
      accountId +
      '/cfd_tunnel/' +
      tunnelId +
      '/connections',
  );
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer ' + token);
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  assert.ok(!JSON.stringify(result).includes(token));
  await assert.rejects(read('b'.repeat(32), tunnelId), /inventory rejected/);
  await assert.rejects(read(accountId, uuid(99)), /inventory rejected/);
  assert.equal(calls.length, 1);
});

test('reader fails closed on transport, HTTP, malformed or excessive body with fixed diagnostics', async () => {
  for (const fetcher of [
    async () => {
      throw new Error('private diagnostic');
    },
    async () => new Response('{}', { status: 403 }),
    async () => new Response('invalid'),
    async () => new Response('x'.repeat(4 * 1024 * 1024 + 1)),
  ]) {
    const read = createVpsReplicaReader(
      { accountId, tunnelId, configurationVersion },
      'synthetic-fixture-token-only',
      fetcher,
    );
    await assert.rejects(read(accountId, tunnelId), {
      message: 'VPS Cloudflare replica inventory rejected; connector admission blocked',
    });
  }
});
