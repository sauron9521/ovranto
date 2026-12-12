// VPS06b.2: fixed-scope read-only Cloudflare connection inventory.
// No credential file access, connector start or Cloudflare writes.
import assert from 'node:assert/strict';

const account = /^[a-f0-9]{32}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// Cloudflare's dedicated connections endpoint returns connector objects,
// each containing its individual edge connections. The tunnel metadata's
// deprecated connections array is not a complete inventory.
export function projectReplicaInventory(payload, accountId, tunnelId, configurationVersion) {
  assert.match(accountId, account);
  assert.match(tunnelId, uuid);
  assert.ok(Number.isSafeInteger(configurationVersion) && configurationVersion > 0);
  assert.equal(payload.success, true);
  assert.deepEqual(payload.errors, []);
  assert.ok(Array.isArray(payload.result) && payload.result.length <= 1000);
  if (Object.hasOwn(payload, 'result_info')) {
    const info = payload.result_info;
    // This endpoint is documented as a single page. Refuse a response
    // claiming additional results rather than guessing pagination semantics.
    assert.equal(info.page, 1);
    assert.equal(info.count, payload.result.length);
    assert.equal(info.total_count, payload.result.length);
    assert.ok(Number.isSafeInteger(info.per_page) && info.per_page >= payload.result.length);
    if (Object.hasOwn(info, 'total_pages'))
      assert.ok(info.total_pages === 1 || (info.total_pages === 0 && !info.count));
  }
  const ids = new Set();
  const connections = new Set();
  for (const replica of payload.result) {
    assert.match(replica.id, uuid);
    assert.ok(!ids.has(replica.id));
    ids.add(replica.id);
    assert.equal(replica.config_version, configurationVersion);
    assert.ok(
      Array.isArray(replica.conns) && replica.conns.length > 0 && replica.conns.length <= 100,
    );
    for (const conn of replica.conns) {
      assert.equal(conn.client_id, replica.id);
      assert.match(conn.id, uuid);
      assert.ok(!connections.has(conn.id));
      connections.add(conn.id);
      if (Object.hasOwn(conn, 'uuid')) assert.equal(conn.uuid, conn.id);
      // Deprecated pending-reconnect status must never be used to discard
      // a competing connector. Treat ambiguous rows as a blocked audit.
      if (Object.hasOwn(conn, 'is_pending_reconnect'))
        assert.equal(conn.is_pending_reconnect, false);
    }
  }
  return { accountId, tunnelId, complete: true, activeConnectorIds: [...ids].sort() };
}

// Match the observeReplicas contract from VPS06a. A caller cannot redirect
// this reader to another account/tunnel or a different HTTP endpoint.
export function createVpsReplicaReader(
  { accountId, tunnelId, configurationVersion },
  token,
  fetcher = fetch,
) {
  assert.match(accountId, account);
  assert.match(tunnelId, uuid);
  assert.ok(Number.isSafeInteger(configurationVersion) && configurationVersion > 0);
  assert.ok(typeof token === 'string' && /^[A-Za-z0-9_-]{20,256}$/.test(token));
  const url =
    'https://api.cloudflare.com/client/v4/accounts/' +
    accountId +
    '/cfd_tunnel/' +
    tunnelId +
    '/connections';
  return async (requestedAccount, requestedTunnel) => {
    try {
      assert.equal(requestedAccount, accountId);
      assert.equal(requestedTunnel, tunnelId);
      const response = await fetcher(url, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      assert.equal(response.ok, true);
      // Bound the actual response body, not just the number of rows.
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          assert.ok(size <= 4 * 1024 * 1024);
          chunks.push(value);
        }
      } finally {
        await reader.cancel();
        reader.releaseLock();
      }
      return projectReplicaInventory(
        JSON.parse(Buffer.concat(chunks).toString('utf8')),
        accountId,
        tunnelId,
        configurationVersion,
      );
    } catch {
      throw new Error('VPS Cloudflare replica inventory rejected; connector admission blocked');
    }
  };
}
