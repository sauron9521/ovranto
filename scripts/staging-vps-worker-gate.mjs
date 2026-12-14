// VPS06b.4c: trusted local admission and one-shot worker handoff.
// The candidate unit remains hard-blocked until the full Guardian is reviewed.
import assert from 'node:assert/strict';
import { assertLegacyVpsDatabaseMode } from './staging-vps-database-barrier.mjs';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  lstatSync,
  readFileSync,
  unlinkSync,
  openSync,
  closeSync,
  fsyncSync,
  constants,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hostPaths,
  verifyOwnedPath,
  verifyTrustedHomePaths,
  observeVpsIdentity,
} from './staging-home-executor.mjs';
import {
  readLocalAcceptance,
  writeLocalAcceptance,
  firewallDigest,
  validateRunningAcceptance,
} from './staging-home-acceptance.mjs';
import { createTrustedIsolationCommands } from './staging-home-isolation.mjs';
import {
  validateVpsBootPreparation,
  validateVpsBootApproval,
  vpsReceiptDigest,
  vpsBootApprovalName,
} from './staging-vps-lifecycle-policy.mjs';
import { validateVpsConnectorLease } from './staging-vps-edge-policy.mjs';
import { vpsReceiptName } from './staging-vm-install-profile.mjs';
import { verifyVpsRecoveryReview } from './staging-vps-recovery-gate.mjs';
import { assertVpsBootWiring } from './staging-vps-boot-guardian.mjs';
import {
  readTrustedVpsGuardianOwnership,
  validateVpsGuardianOwnership,
} from './staging-vps-guardian-state.mjs';
import { withTrustedVpsResources } from './staging-vps-guardian-resources.mjs';
import { verifyBpfAttachment } from './staging-vm-connector-egress.mjs';
import { verifyLoadedCredential } from './staging-vm-live-connector-guardian.mjs';

export const guardianUnit = 'ovranto-vps-connector-guardian.service';
export const workerUnit = 'ovranto-vps-connector.service';
export const readyName = 'vps-connector-worker-ready.json';
export const startedName = 'vps-connector-worker-started.json';
const originUnit = 'ovranto-vps-private-edge.service';
const sha = (value) => createHash('sha256').update(value).digest('hex');
const digest = (value) => sha(JSON.stringify(value));
const invocation = (value) => {
  assert.match(value, /^[a-f0-9]{32}$/);
  assert.notEqual(value, '0'.repeat(32));
  return value;
};
const date = (value) => {
  const ms = Date.parse(value);
  assert.equal(new Date(ms).toISOString(), value);
  return ms;
};

export function createVpsWorkerReady(state, consumed, now = Date.now()) {
  validateVpsGuardianOwnership(state, consumed, {
    machineIdSha256: state.context.machineIdSha256,
    bootId: state.context.bootId,
  });
  validateVpsConnectorLease(consumed, state.context, state.bootApproval, 'launch', now);
  assert.ok(date(state.startedAt) <= now);
  const expires = Math.min(now + 30_000, date(consumed.launchUntil), date(state.deadlineAt));
  assert.ok(now < expires);
  return {
    schemaVersion: 1,
    profile: 'vps',
    approvalId: state.approvalId,
    stateSha256: digest(state),
    guardianInvocation: invocation(state.guardianInvocation),
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(expires).toISOString(),
  };
}

export function validateVpsWorkerReady(ready, state, consumed, now = Date.now()) {
  const issued = date(ready.issuedAt);
  assert.deepEqual(ready, createVpsWorkerReady(state, consumed, issued));
  assert.ok(issued <= now && now < date(ready.expiresAt));
  validateVpsConnectorLease(consumed, state.context, state.bootApproval, 'launch', now);
}

export function workerStartRecord(ready, state, consumed, workerInvocation, now = Date.now()) {
  validateVpsWorkerReady(ready, state, consumed, now);
  return {
    schemaVersion: 1,
    profile: 'vps',
    approvalId: state.approvalId,
    stateSha256: digest(state),
    readySha256: digest(ready),
    guardianInvocation: state.guardianInvocation,
    workerInvocation: invocation(workerInvocation),
    authorizedAt: new Date(now).toISOString(),
  };
}

const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
const privatePath = (name) => join(hostPaths.private, name);
const read = (name) => readLocalAcceptance(privatePath(name), verifyOwnedPath);
function run(binary, args) {
  verifyOwnedPath(binary, 'executable');
  return execFileSync(binary, args, {
    env,
    encoding: 'utf8',
    timeout: 10000,
    maxBuffer: 4 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
const unit = (name, property) =>
  run('/usr/bin/systemctl', ['show', '--property=' + property, '--value', name]);
function absent(path) {
  try {
    lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error('Existing worker evidence requires review');
}
function trustedDigest(file, limit = 32768) {
  verifyOwnedPath(file, 'file');
  const st = lstatSync(file);
  assert.ok(st.size > 0 && st.size <= limit);
  return sha(readFileSync(file));
}
function checkUnit(name, expected) {
  const installed = '/etc/systemd/system/' + name;
  assert.equal(unit(name, 'FragmentPath'), installed);
  assert.equal(unit(name, 'DropInPaths'), '');
  assert.equal(unit(name, 'NeedDaemonReload'), 'no');
  assert.equal(unit(name, 'UnitFileState'), 'static');
  assert.equal(trustedDigest(installed), expected);
  assert.equal(trustedDigest(join(hostPaths.code, 'infra/services', name)), expected);
}
function checkBpf(name) {
  assert.equal(unit(name, 'ControlGroup'), '/system.slice/' + name);
  verifyBpfAttachment(
    run('/usr/sbin/bpftool', ['-j', 'cgroup', 'show', '/sys/fs/cgroup/system.slice/' + name]),
  );
}

// This is intentionally separate from the boot guard's closed-origin check.
// The currently active origin must remain the exact approved invocation.
export function verifyVpsRuntimeContext(state, assertOwnership) {
  verifyTrustedHomePaths();
  const base = state.context;
  verifyOwnedPath('/etc/machine-id', 'file');
  const identity = observeVpsIdentity();
  const vps = read(vpsReceiptName);
  const boot = read(vpsBootApprovalName);
  const record = validateVpsBootApproval(boot, vps, identity);
  const guard = () => {
    assertLegacyVpsDatabaseMode();
    assertOwnership();
    assert.deepEqual(observeVpsIdentity(), identity);
    assert.deepEqual(read(vpsReceiptName), vps);
    assert.deepEqual(read(vpsBootApprovalName), boot);
    assert.deepEqual(boot, state.bootApproval);
    validateVpsBootApproval(boot, vps, identity);
    assert.equal(vpsReceiptDigest(vps), base.receiptSha256);
    assert.equal(record.firewallSha256, base.firewallSha256);
    assert.ok(Date.now() < date(state.deadlineAt));
    assertVpsBootWiring();
    assert.equal(unit('docker.service', 'ActiveState'), 'active');
    assert.equal(unit('ovranto-vps-boot-guardian.service', 'ActiveState'), 'active');
    assert.equal(unit('caddy.service', 'LoadState'), 'masked');
    for (const name of [
      'caddy.service',
      'cloudflared.service',
      'ovranto-vm-lab-private-edge.service',
      'ovranto-vm-lab-connector.service',
      'ovranto-vm-lab-live-connector.service',
      'ovranto-vm-lab-connector-guardian.service',
      'ovranto-vm-lab-connector-rehearsal.service',
      'ovranto-vm-lab-connector-rehearsal-worker.service',
    ]) {
      assert.equal(unit(name, 'ActiveState'), 'inactive');
    }
    assert.equal(unit(originUnit, 'ActiveState'), 'active');
    assert.equal(unit(originUnit, 'InvocationID'), base.edgeInvocation);
    assert.equal(unit(guardianUnit, 'ActiveState'), 'active');
    assert.equal(unit(guardianUnit, 'InvocationID'), state.guardianInvocation);
    assert.equal(Number(run('/usr/bin/id', ['-u', 'caddy'])), base.caddyUid);
    assert.equal(Number(run('/usr/bin/id', ['-u', 'ovranto-tunnel'])), base.connectorUid);
  };
  guard();
  checkUnit(originUnit, base.edgeUnitSha256);
  checkUnit(guardianUnit, base.guardianUnitSha256);
  assert.equal(
    trustedDigest(join(hostPaths.code, 'scripts/staging-vps-connector-guardian.mjs'), 256 * 1024),
    base.guardianCodeSha256,
  );
  checkBpf(originUnit);
  assert.equal(trustedDigest('/etc/ovranto/staging-home-edge/Caddyfile'), base.edgeConfigSha256);
  assert.equal(
    trustedDigest(join(hostPaths.code, 'infra/proxy/Caddyfile.staging-home')),
    base.edgeConfigSha256,
  );
  assert.equal(trustedDigest('/etc/ovranto/staging-home-edge/origin-ca.crt'), base.caSha256);
  const commands = createTrustedIsolationCommands({
    guard,
    verifyPath: verifyOwnedPath,
    paths: hostPaths,
  });
  const network = commands.network();
  const rules = commands.readRules();
  validateVpsBootPreparation(
    readLocalAcceptance('/run/ovranto-vps-boot/firewall-prepared.json', verifyOwnedPath),
    vps,
    boot,
    identity,
    rules,
  );
  validateRunningAcceptance(
    record,
    network,
    commands.containers(),
    commands.volumes(),
    commands.links('br-' + network.Id.slice(0, 12)),
    firewallDigest(rules),
    commands.caddyUid(),
  );
  verifyVpsRecoveryReview(vps, identity, {
    guard,
    verifyPath: verifyOwnedPath,
    privateDirectory: hostPaths.private,
  });
  assert.equal(firewallDigest(commands.readRules()), base.firewallSha256);
  guard();
}

export function verifyActiveVpsRuntime(state) {
  return verifyVpsRuntimeContext(state, () =>
    assert.deepEqual(readTrustedVpsGuardianOwnership(), state),
  );
}

function checkWorker(state) {
  const base = state.context;
  assert.equal(unit(workerUnit, 'ActiveState'), 'activating');
  assert.equal(unit(workerUnit, 'SubState'), 'start-pre');
  assert.equal(unit(workerUnit, 'ControlPID'), String(process.pid));
  checkUnit(workerUnit, base.connectorUnitSha256);
  assert.equal(unit(workerUnit, 'User'), 'ovranto-tunnel');
  assert.equal(unit(workerUnit, 'Group'), 'ovranto-tunnel');
  assert.equal(unit(workerUnit, 'Restart'), 'no');
  assert.equal(unit(workerUnit, 'KillMode'), 'control-group');
  checkBpf(workerUnit);
  assert.equal(
    trustedDigest(join(hostPaths.code, 'scripts/staging-vps-worker-gate.mjs'), 128 * 1024),
    base.workerGateSha256,
  );
  assert.equal(
    trustedDigest('/usr/bin/cloudflared', 128 * 1024 * 1024),
    base.connectorBinarySha256,
  );
  const cfg = '/etc/ovranto/staging-home-edge/connector.yml';
  assert.equal(trustedDigest(cfg), base.connectorConfigSha256);
  assert.deepEqual(readFileSync(cfg), Buffer.from('{}\n'));
  verifyOwnedPath('/usr/bin/pgrep', 'executable');
  const result = spawnSync('/usr/bin/pgrep', ['-x', 'cloudflared'], {
    env,
    encoding: 'utf8',
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.ok(!result.error && result.status === 1 && result.stdout.trim() === '');
  return invocation(unit(workerUnit, 'InvocationID'));
}

export async function authorizeVpsWorker() {
  verifyTrustedHomePaths();
  const state = readTrustedVpsGuardianOwnership();
  return withTrustedVpsResources(
    state,
    {
      active: verifyActiveVpsRuntime,
      stopped: () => assert.fail('Worker admission cannot clean resources'),
    },
    (ops) => {
      const consumed = read('vps-connector-consumed-' + state.approvalId + '.json');
      const ready = read(readyName);
      absent(privatePath(startedName));
      validateVpsWorkerReady(ready, state, consumed);
      const workerInvocation = checkWorker(state);
      ops.verifyResources();
      verifyLoadedCredential(
        '/run/credentials/' + workerUnit,
        state.context.connectorUid,
        state.context.tokenSha256,
      );
      assert.deepEqual(read(readyName), ready);
      assert.deepEqual(read('vps-connector-consumed-' + state.approvalId + '.json'), consumed);
      assert.equal(checkWorker(state), workerInvocation);
      const started = workerStartRecord(ready, state, consumed, workerInvocation);
      writeLocalAcceptance(privatePath(startedName), started);
      unlinkSync(privatePath(readyName));
      const fd = openSync(hostPaths.private, constants.O_RDONLY | constants.O_DIRECTORY);
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      return started;
    },
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.deepEqual(process.argv.slice(2), ['worker-gate']);
    await authorizeVpsWorker();
    process.stdout.write('VPS worker gate PASS; external acceptance pending.\n');
  } catch {
    process.stderr.write('VPS worker admission rejected; inspect state manually.\n');
    process.exitCode = 1;
  }
}
