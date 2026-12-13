// VPS06b.4b: bounded ACL and connector-only nftables operations.
// No CLI, no worker startup. A trusted active-origin adapter must supply guards.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  realpathSync,
  constants,
  openSync,
  closeSync,
  fsyncSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  hostPaths,
  verifyOwnedPath,
  verifyTrustedHomePaths,
  withExclusiveHomeLock,
} from './staging-home-executor.mjs';
import { readLocalAcceptance, writeLocalAcceptance } from './staging-home-acceptance.mjs';
import { readTrustedVpsGuardianOwnership } from './staging-vps-guardian-state.mjs';
import { createTrustedIsolationCommands } from './staging-home-isolation.mjs';
import {
  connectorPortRules,
  connectorTableSnapshot,
  vpsConnectorTable,
} from './staging-vm-connector-ports.mjs';
import { verifyConnectorPortPolicy } from './staging-vm-live-connector-policy.mjs';
import { aclContract, aclTransition } from './staging-vm-connector-lifecycle.mjs';
import { edgeIps, egressIps } from './staging-vm-connector-egress.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const stateDigest = (state) => sha(JSON.stringify(state));
const runtime = '/run/ovranto-staging-home-edge';
const paths = { directory: runtime, socket: runtime + '/origin.sock' };
const marker = (kind) => 'vps-connector-resource-' + kind + '.json';
const kinds = ['directory', 'socket', 'firewall-intent', 'firewall'];
const table = vpsConnectorTable;

export function vpsPortRules(uid) {
  return connectorPortRules(uid, edgeIps, egressIps, table);
}

function ownedRecord(state, kind, evidence) {
  assert.ok(kinds.includes(kind));
  return {
    schemaVersion: 1,
    approvalId: state.approvalId,
    stateSha256: stateDigest(state),
    kind,
    evidence,
  };
}

function observedPolicy(output, uid) {
  verifyConnectorPortPolicy(output, uid, edgeIps, egressIps, table);
  const rows = JSON.parse(output).nftables.filter((row) => !row.metainfo);
  const handles = rows.map((row) => Object.values(row)[0].handle);
  return { policySha256: sha(connectorTableSnapshot(output, table).policy), handles };
}

// The caller serializes every operation under the trusted operation lock.
// No deletion of a table without an exact post-creation receipt. A crash
// between kernel creation and receipt publication requires manual review.
export function createVpsResourceOperations(state, adapters) {
  const base = state.context;
  const uid = base.connectorUid;
  const rules = vpsPortRules(uid);
  assert.equal(sha(rules), base.portPolicySha256);
  const guard = (phase) => adapters.guard(state, phase);
  const read = (kind, evidence) => {
    const record = adapters.read(marker(kind));
    assert.deepEqual(record, ownedRecord(state, kind, evidence));
  };
  const publish = (kind, evidence) =>
    adapters.publish(marker(kind), ownedRecord(state, kind, evidence));
  const policy = () => observedPolicy(adapters.readTable(), uid);
  const acl = (kind) => {
    const observed = adapters.observeAcl(kind);
    if (observed === null) return null;
    assert.equal(observed.uid, base.caddyUid);
    assert.deepEqual(observed.identity, base[kind]);
    return { mode: observed.mode, acl: observed.acl };
  };
  const verifyFirewall = () => {
    guard('active');
    read('firewall-intent', { rulesSha256: sha(rules) });
    read('firewall', policy());
  };
  return {
    checkPortPolicy() {
      guard('active');
      for (const kind of kinds) assert.equal(adapters.exists(marker(kind)), false);
      assert.equal(adapters.tablePresent(), false);
      adapters.checkRules(rules);
    },
    applyPortPolicy() {
      guard('active');
      assert.equal(adapters.tablePresent(), false);
      for (const kind of kinds) assert.equal(adapters.exists(marker(kind)), false);
      publish('firewall-intent', { rulesSha256: sha(rules) });
      guard('active');
      assert.equal(adapters.tablePresent(), false);
      adapters.applyRules(rules);
      publish('firewall', policy());
      verifyFirewall();
    },
    verifyPortPolicy: verifyFirewall,
    grant(kind) {
      assert.ok(['directory', 'socket'].includes(kind));
      verifyFirewall();
      if (kind === 'socket') {
        read('directory', base.directory);
        assert.equal(aclTransition('directory', uid, acl('directory'), 'monitor'), 'valid');
      }
      assert.equal(adapters.exists(marker(kind)), false);
      assert.equal(aclTransition(kind, uid, acl(kind), 'grant'), 'grant');
      publish(kind, base[kind]);
      guard('active');
      assert.equal(aclTransition(kind, uid, acl(kind), 'grant'), 'grant');
      adapters.grantAcl(kind, uid, aclContract(kind, uid).entry);
      assert.equal(aclTransition(kind, uid, acl(kind), 'monitor'), 'valid');
    },
    verifyResources() {
      verifyFirewall();
      for (const kind of ['directory', 'socket']) {
        read(kind, base[kind]);
        assert.equal(aclTransition(kind, uid, acl(kind), 'monitor'), 'valid');
      }
    },
    revoke(kind) {
      assert.ok(['directory', 'socket'].includes(kind));
      guard('cleanup');
      const observed = acl(kind);
      const action = aclTransition(kind, uid, observed, 'cleanup');
      if (!adapters.exists(marker(kind))) {
        assert.notEqual(action, 'revoke');
        return;
      }
      read(kind, base[kind]);
      if (action === 'revoke') {
        guard('cleanup');
        assert.equal(aclTransition(kind, uid, acl(kind), 'cleanup'), 'revoke');
        adapters.revokeAcl(kind, uid);
        assert.equal(aclTransition(kind, uid, acl(kind), 'cleanup'), 'unchanged');
      }
      adapters.remove(marker(kind));
    },
    removePortPolicy() {
      guard('cleanup');
      for (const kind of ['socket', 'directory'])
        assert.equal(adapters.exists(marker(kind)), false);
      const intent = adapters.exists(marker('firewall-intent'));
      const receipt = adapters.exists(marker('firewall'));
      if (intent) read('firewall-intent', { rulesSha256: sha(rules) });
      if (adapters.tablePresent()) {
        assert.ok(intent && receipt, 'Unproven firewall ownership; manual review required');
        read('firewall', policy());
        guard('cleanup');
        read('firewall', policy());
        adapters.applyRules('delete table inet ' + table + '\n');
        assert.equal(adapters.tablePresent(), false);
      }
      if (receipt) {
        assert.ok(intent);
        const record = adapters.read(marker('firewall'));
        assert.deepEqual(record, ownedRecord(state, 'firewall', record.evidence));
        adapters.remove(marker('firewall'));
      }
      if (intent) adapters.remove(marker('firewall-intent'));
    },
  };
}

// Fixed privileged adapter. The supplied guards must independently verify
// active origin/guardian, lease/recovery, application firewall and, during
// cleanup, absence of the owned worker. The shared lock is held per call.
export async function withTrustedVpsResources(state, guards, operation) {
  verifyTrustedHomePaths();
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    const guard = (expected, phase) => {
      assert.deepEqual(readTrustedVpsGuardianOwnership(), expected);
      assert.ok(['active', 'cleanup'].includes(phase));
      if (phase === 'active') {
        assert.ok(Date.now() < Date.parse(expected.deadlineAt));
        guards.active(expected);
      } else guards.stopped(expected);
    };
    const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
    const run = (binary, args) => {
      verifyOwnedPath(binary, 'executable');
      return execFileSync(binary, args, {
        env,
        encoding: 'utf8',
        timeout: 10000,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    };
    const exists = (file) => {
      try {
        lstatSync(file);
        return true;
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    };
    const recordPath = (name) => {
      assert.ok(kinds.some((kind) => name === marker(kind)));
      return join(hostPaths.private, name);
    };
    const isolation = createTrustedIsolationCommands({
      guard: () => assert.deepEqual(readTrustedVpsGuardianOwnership(), state),
      verifyPath: verifyOwnedPath,
      paths: hostPaths,
    });
    const observeAcl = (kind) => {
      const file = paths[kind];
      assert.ok(file);
      if (!exists(file)) return null;
      const st = lstatSync(file, { bigint: true });
      assert.equal(realpathSync(file), file);
      assert.ok(kind === 'directory' ? st.isDirectory() : st.isSocket());
      return {
        uid: Number(st.uid),
        identity: { dev: st.dev.toString(), ino: st.ino.toString() },
        mode: Number(st.mode & 0o7777n),
        acl: run('/usr/bin/getfacl', ['-cpn', '--', file]),
      };
    };
    const adapters = {
      guard,
      exists: (name) => exists(recordPath(name)),
      read: (name) => readLocalAcceptance(recordPath(name), verifyOwnedPath),
      publish: (name, value) => writeLocalAcceptance(recordPath(name), value),
      remove: (name) => {
        verifyOwnedPath(recordPath(name), 'file');
        unlinkSync(recordPath(name));
        const fd = openSync(hostPaths.private, constants.O_RDONLY | constants.O_DIRECTORY);
        try {
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
      },
      tablePresent: () => {
        const rows = JSON.parse(run('/usr/sbin/nft', ['-j', 'list', 'tables'])).nftables;
        assert.ok(Array.isArray(rows));
        return rows.some((row) => row.table?.family === 'inet' && row.table?.name === table);
      },
      readTable: () => run('/usr/sbin/nft', ['-j', '-nn', 'list', 'table', 'inet', table]),
      checkRules: isolation.checkRules,
      applyRules: isolation.applyRules,
      observeAcl,
      grantAcl: (kind, uid, entry) =>
        run('/usr/bin/setfacl', ['-m', 'u:' + uid + ':' + entry, '--', paths[kind]]),
      revokeAcl: (kind) => run('/usr/bin/setfacl', ['-b', '--', paths[kind]]),
    };
    return operation(createVpsResourceOperations(state, adapters));
  });
}
