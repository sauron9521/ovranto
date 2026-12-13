// VPS07a: a closed connector must have no unresolved ownership evidence.
// Never delete an artifact or a firewall table in this admission check.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { hostPaths, verifyOwnedPath } from './staging-home-executor.mjs';
import { connectorTable, vpsConnectorTable } from './staging-vm-connector-ports.mjs';

const unresolved = Object.freeze([
  'vps-connector-active.json',
  'vps-connector-worker-ready.json',
  'vps-connector-worker-started.json',
  'vps-connector-resource-directory.json',
  'vps-connector-resource-socket.json',
  'vps-connector-resource-firewall-intent.json',
  'vps-connector-resource-firewall.json',
  'vm-lab-connector-approved.json',
  'vm-lab-connector-active.json',
  'vm-lab-connector-firewall.json',
  'vm-lab-live-connector-approved.json',
  'vm-lab-live-connector-active.json',
  'vm-lab-live-connector-firewall.json',
  'vm-lab-live-connector-worker-ready.json',
  'vm-lab-live-connector-worker-started.json',
  'local-acceptance.json',
  'vm-lab-acceptance.json',
]);
function listTrustedTables() {
  verifyOwnedPath('/usr/sbin/nft', 'executable');
  return execFileSync('/usr/sbin/nft', ['-j', 'list', 'tables'], {
    env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
    encoding: 'utf8',
    timeout: 10000,
    maxBuffer: 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// Inspect the exact private namespace, including dangling links. Completed
// and consumed historical evidence is deliberately not rejected or removed.
export function assertVpsConnectorQuiescent({
  allowPendingApproval = false,
  inspect = lstatSync,
  listTables = listTrustedTables,
} = {}) {
  assert.equal(typeof allowPendingApproval, 'boolean');
  const names = allowPendingApproval ? unresolved : [...unresolved, 'vps-connector-approved.json'];
  for (const name of names) {
    try {
      inspect(join(hostPaths.private, name));
      throw new Error('Unresolved connector evidence; manual review required');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const { nftables } = JSON.parse(listTables());
  assert.ok(Array.isArray(nftables));
  for (const row of nftables) {
    if (Object.hasOwn(row, 'metainfo')) continue;
    assert.deepEqual(Object.keys(row), ['table']);
    assert.equal(typeof row.table.family, 'string');
    assert.equal(typeof row.table.name, 'string');
    assert.ok(
      ![connectorTable, vpsConnectorTable].includes(row.table.name),
      'Unresolved connector firewall; manual review required',
    );
  }
}
