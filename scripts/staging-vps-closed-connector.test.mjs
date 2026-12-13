import assert from 'node:assert/strict';
import { test } from 'vitest';
import { readFileSync } from 'node:fs';
import { assertVpsConnectorQuiescent } from './staging-vps-closed-connector.mjs';

function fixture(names = [], tables = []) {
  const inspected = [];
  const options = {
    inspect: (path) => {
      assert.ok(path.startsWith('/etc/ovranto/staging-home/'));
      inspected.push(path);
      if (names.some((name) => path.endsWith('/' + name))) return {}; // any existing object, including dangling link
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    },
    listTables: () =>
      JSON.stringify({
        nftables: [
          { metainfo: {} },
          ...tables.map((name) => ({ table: { family: 'inet', name } })),
        ],
      }),
  };
  return { options, inspected };
}
test('VPS closed admission retains completed history and unrelated application firewall', () => {
  const f = fixture(
    ['vps-connector-consumed-example.json', 'vps-connector-completed-example.json'],
    ['ovranto_staging_home', 'filter'],
  );
  assertVpsConnectorQuiescent(f.options);
  assert.ok(f.inspected.length > 10);
});
test('all interrupted ownership and foreign-profile records block closed admission', () => {
  for (const name of [
    'vps-connector-active.json',
    'vps-connector-worker-ready.json',
    'vps-connector-worker-started.json',
    'vps-connector-resource-directory.json',
    'vps-connector-resource-socket.json',
    'vps-connector-resource-firewall-intent.json',
    'vps-connector-resource-firewall.json',
    'vm-lab-live-connector-active.json',
    'vm-lab-connector-firewall.json',
    'local-acceptance.json',
    'vm-lab-acceptance.json',
  ]) {
    const f = fixture([name]);
    assert.throws(() => assertVpsConnectorQuiescent(f.options), /manual review/);
    assert.throws(
      () => assertVpsConnectorQuiescent({ ...f.options, allowPendingApproval: true }),
      /manual review/,
    );
  }
});
test('only pre-consumption admission allows a pending VPS connector approval', () => {
  const f = fixture(['vps-connector-approved.json']);
  assert.throws(() => assertVpsConnectorQuiescent(f.options));
  assertVpsConnectorQuiescent({ ...f.options, allowPendingApproval: true });
});
test('unowned connector table and incomplete observations fail closed', () => {
  for (const name of ['ovranto_vps_connector', 'ovranto_vm_connector']) {
    const f = fixture([], [name]);
    assert.throws(() => assertVpsConnectorQuiescent(f.options), /manual review/);
  }
  const f = fixture();
  assert.throws(() =>
    assertVpsConnectorQuiescent({
      ...f.options,
      inspect: () => {
        throw Object.assign(new Error('permission'), { code: 'EACCES' });
      },
    }),
  );
  for (const output of ['{}', 'invalid', '{"nftables":[{"rule":{}}]}']) {
    assert.throws(() => assertVpsConnectorQuiescent({ ...f.options, listTables: () => output }));
  }
});
test('boot, origin and pending Guardian admission share the same closed-boundary check', () => {
  for (const script of ['staging-vps-boot-guardian.mjs', 'staging-vps-private-edge.mjs']) {
    assert.match(
      readFileSync(new URL('./' + script, import.meta.url), 'utf8'),
      /assertVpsConnectorQuiescent\(\);/,
    );
  }
  const guardian = readFileSync(
    new URL('./staging-vps-connector-guardian.mjs', import.meta.url),
    'utf8',
  );
  assert.match(guardian, /assertVpsConnectorQuiescent\(\{ allowPendingApproval: true \}\);/);
});
