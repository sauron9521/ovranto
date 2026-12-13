import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'vitest';
import { vpsConnectorTable, connectorPortRules } from './staging-vm-connector-ports.mjs';
import { edgeIps, egressIps } from './staging-vm-connector-egress.mjs';
import { aclContract } from './staging-vm-connector-lifecycle.mjs';
import { createVpsResourceOperations, vpsPortRules } from './staging-vps-guardian-resources.mjs';
const match = (left, right) => ({ match: { op: '==', left, right } });
function rows() {
  const dns = ['127.0.0.53', '127.0.0.54'];
  const https = egressIps
    .map((x) => x.slice(0, -3))
    .filter((ip) => !dns.includes(ip) && !edgeIps.includes(ip));
  const specs = [
    [dns, 'udp', 53],
    [dns, 'tcp', 53],
    [edgeIps, 'tcp', 7844],
    [edgeIps, 'udp', 7844],
    [https, 'tcp', 443],
    null,
  ];
  return [
    { metainfo: { json_schema_version: 1 } },
    { table: { family: 'inet', name: vpsConnectorTable, handle: 1 } },
    {
      chain: {
        family: 'inet',
        table: vpsConnectorTable,
        name: 'output_guard',
        type: 'filter',
        hook: 'output',
        prio: -5,
        policy: 'accept',
        handle: 2,
      },
    },
    ...specs.map((spec, i) => ({
      rule: {
        family: 'inet',
        table: vpsConnectorTable,
        chain: 'output_guard',
        handle: i + 3,
        expr: [
          match({ meta: { key: 'skuid' } }, 995),
          ...(spec
            ? [
                match({ payload: { protocol: 'ip', field: 'daddr' } }, { set: [...spec[0]] }),
                match({ payload: { protocol: spec[1], field: 'dport' } }, spec[2]),
              ]
            : []),
          { counter: { packets: i, bytes: 0 } },
          spec ? { accept: null } : { reject: null },
        ],
      },
    })),
  ];
}

function fixture() {
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const state = {
    approvalId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    context: {
      connectorUid: 995,
      caddyUid: 997,
      directory: { dev: '1', ino: '2' },
      socket: { dev: '1', ino: '3' },
      portPolicySha256: hash(vpsPortRules(995)),
    },
  };
  const records = new Map();
  const events = [];
  const acl = Object.fromEntries(
    ['directory', 'socket'].map((kind) => {
      const c = aclContract(kind, 995);
      return [
        kind,
        {
          uid: 997,
          identity: structuredClone(state.context[kind]),
          mode: c.baselineMode,
          acl: c.baseline,
        },
      ];
    }),
  );
  const kernel = rows();
  let present = false;
  let stopped = true;
  const adapters = {
    guard: (s, phase) => {
      assert.equal(s, state);
      if (phase === 'cleanup') assert.ok(stopped);
    },
    exists: (name) => records.has(name),
    read: (name) => {
      assert.ok(records.has(name));
      return structuredClone(records.get(name));
    },
    publish: (name, value) => {
      assert.ok(!records.has(name));
      records.set(name, structuredClone(value));
      events.push('publish:' + value.kind);
    },
    remove: (name) => {
      assert.ok(records.delete(name));
    },
    tablePresent: () => present,
    readTable: () => {
      assert.ok(present);
      return JSON.stringify({ nftables: kernel });
    },
    checkRules: (rules) => {
      assert.equal(rules, vpsPortRules(995));
      events.push('check');
    },
    applyRules: (rules) => {
      if (rules === vpsPortRules(995)) {
        assert.ok(!present);
        present = true;
        events.push('apply');
      } else {
        assert.equal(rules, 'delete table inet ovranto_vps_connector\n');
        assert.ok(present);
        present = false;
        events.push('delete');
      }
    },
    observeAcl: (kind) => structuredClone(acl[kind]),
    grantAcl: (kind, uid, entry) => {
      const c = aclContract(kind, uid);
      assert.equal(entry, c.entry);
      acl[kind].acl = c.granted;
      acl[kind].mode = c.grantedMode;
      events.push('grant:' + kind);
    },
    revokeAcl: (kind, uid) => {
      const c = aclContract(kind, uid);
      acl[kind].acl = c.baseline;
      acl[kind].mode = c.baselineMode;
      events.push('revoke:' + kind);
    },
  };
  const ops = createVpsResourceOperations(state, adapters);
  return {
    state,
    records,
    events,
    acl,
    kernel,
    adapters,
    ops,
    setPresent: () => {
      present = true;
    },
    setRunning: () => {
      stopped = false;
    },
  };
}

test('VPS port policy uses only its dedicated table; VM remains unchanged', () => {
  const rules = vpsPortRules(995);
  assert.match(rules, /^create table inet ovranto_vps_connector\n/);
  assert.ok(!rules.includes('ovranto_vm_connector') && !rules.includes('ovranto_staging_home'));
  assert.match(
    connectorPortRules(995, edgeIps, egressIps),
    /^create table inet ovranto_vm_connector\n/,
  );
  assert.throws(() => connectorPortRules(995, edgeIps, egressIps, 'ovranto_staging_home'));
});

test('resource intent precedes mutation, exact kernel receipt precedes ACL, cleanup is idempotent', () => {
  const f = fixture();
  f.ops.checkPortPolicy();
  f.ops.applyPortPolicy();
  assert.throws(() => f.ops.grant('socket'));
  f.ops.grant('directory');
  f.ops.grant('socket');
  f.ops.verifyResources();
  assert.deepEqual(f.events, [
    'check',
    'publish:firewall-intent',
    'apply',
    'publish:firewall',
    'publish:directory',
    'grant:directory',
    'publish:socket',
    'grant:socket',
  ]);
  assert.throws(() => f.ops.removePortPolicy());
  f.ops.revoke('socket');
  f.ops.revoke('directory');
  f.ops.removePortPolicy();
  assert.deepEqual(f.events.slice(-3), ['revoke:socket', 'revoke:directory', 'delete']);
  assert.equal(f.records.size, 0);
  f.ops.revoke('socket');
  f.ops.revoke('directory');
  f.ops.removePortPolicy();
  assert.equal(f.records.size, 0);
});

test('existing or interrupted unreceipted firewall is retained for manual review', () => {
  const f = fixture();
  f.setPresent();
  assert.throws(() => f.ops.checkPortPolicy());
  assert.throws(() => f.ops.applyPortPolicy());
  assert.throws(() => f.ops.removePortPolicy());
  assert.deepEqual(f.events, []);
  const g = fixture();
  const publish = g.adapters.publish;
  g.adapters.publish = (name, value) => {
    if (value.kind === 'firewall') throw new Error('disk failure');
    publish(name, value);
  };
  assert.throws(() => g.ops.applyPortPolicy());
  assert.throws(() => g.ops.removePortPolicy());
  assert.equal(g.adapters.tablePresent(), true);
  assert.ok(!g.events.includes('delete'));
});

test('replaced table handles, changed ACL inode and unproven worker shutdown block cleanup', () => {
  const f = fixture();
  f.ops.applyPortPolicy();
  f.kernel[1].table.handle = 99;
  assert.throws(() => f.ops.removePortPolicy());
  assert.ok(!f.events.includes('delete'));
  const g = fixture();
  g.ops.applyPortPolicy();
  g.ops.grant('directory');
  g.ops.grant('socket');
  g.acl.socket.identity.ino = '99';
  assert.throws(() => g.ops.revoke('socket'));
  assert.ok(!g.events.includes('revoke:socket'));
  const h = fixture();
  h.ops.applyPortPolicy();
  h.setRunning();
  assert.throws(() => h.ops.removePortPolicy());
  assert.ok(!h.events.includes('delete'));
});

test('ACL intent supports interrupted grants but never adopts an unrecorded grant', () => {
  const f = fixture();
  f.ops.applyPortPolicy();
  f.adapters.grantAcl = () => {
    throw new Error('interruption');
  };
  assert.throws(() => f.ops.grant('directory'));
  f.ops.revoke('directory');
  f.ops.removePortPolicy();
  assert.equal(f.records.size, 0);
  const g = fixture();
  const c = aclContract('socket', 995);
  g.acl.socket.acl = c.granted;
  g.acl.socket.mode = c.grantedMode;
  assert.throws(() => g.ops.revoke('socket'));
  assert.ok(!g.events.includes('revoke:socket'));
});
