import { assertVpsConnectorQuiescent } from './staging-vps-closed-connector.mjs';
// VPS06b.6: trusted admission collector and bounded supervisor candidate.
// The Guardian and Worker units remain explicitly blocked until host acceptance.
import assert from 'node:assert/strict';
import { assertLegacyVpsDatabaseMode } from './staging-vps-database-barrier.mjs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  hostPaths,
  verifyTrustedHomePaths,
  verifyOwnedPath,
  observeVpsIdentity,
} from './staging-home-executor.mjs';
import { readLocalAcceptance } from './staging-home-acceptance.mjs';
import { readPrivateRecoveryFile } from './staging-home-recovery-gate.mjs';
import { readVpsRecoveryEvidence } from './staging-vps-recovery-gate.mjs';
import { validateVpsEdgeContext, validateVpsConnectorLease } from './staging-vps-edge-policy.mjs';
import {
  validateVpsBootApproval,
  vpsReceiptDigest,
  vpsBootApprovalName,
} from './staging-vps-lifecycle-policy.mjs';
import { vpsReceiptName, labReceiptName } from './staging-vm-install-profile.mjs';
import {
  approvalName,
  activeName,
  readTrustedVpsGuardianOwnership,
} from './staging-vps-guardian-state.mjs';
import {
  guardianUnit,
  workerUnit,
  readyName,
  startedName,
  verifyVpsRuntimeContext,
  validateVpsWorkerReady,
} from './staging-vps-worker-gate.mjs';
import {
  assertTrustedVpsWorkerClosed,
  assertTrustedVpsWorkerStopped,
  observeTrustedVpsWorker,
  stopTrustedVpsWorker,
} from './staging-vps-host-controller.mjs';
import { runTrustedVpsGuardian } from './staging-vps-guardian-integration.mjs';
import { cloudflareReader } from './staging-home-access.mjs';
import { createVpsReplicaReader } from './staging-vps-replica-audit.mjs';
import { verifyConnectorToken } from './staging-vm-connector-approval.mjs';
import { aclTransition } from './staging-vm-connector-lifecycle.mjs';
import { vpsPortRules } from './staging-vps-guardian-resources.mjs';
import { pilotMaxMs } from './staging-vps-guardian-session.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const digest = (value) => sha(JSON.stringify(value));
const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
const origin = 'ovranto-vps-private-edge.service';
const runtime = '/run/ovranto-staging-home-edge';
const path = (name) => join(hostPaths.private, name);
const read = (name) => readLocalAcceptance(path(name), verifyOwnedPath);
function exists(file) {
  try {
    lstatSync(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
function run(binary, args, timeout = 10000) {
  verifyOwnedPath(binary, 'executable');
  return execFileSync(binary, args, {
    env,
    timeout,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
const unit = (name, property) =>
  run('/usr/bin/systemctl', ['show', name, '--property=' + property, '--value']);
function bytes(file, limit = 32768) {
  verifyOwnedPath(file, 'file');
  const st = lstatSync(file);
  assert.ok(st.size > 0 && st.size <= limit);
  const result = readFileSync(file);
  assert.equal(result.length, st.size);
  return result;
}
function privateBytes(file, limit) {
  verifyOwnedPath(file, 'file');
  return readPrivateRecoveryFile(file, limit);
}
function installed(name) {
  const file = '/etc/systemd/system/' + name;
  assert.equal(unit(name, 'FragmentPath'), file);
  assert.equal(unit(name, 'DropInPaths'), '');
  assert.equal(unit(name, 'NeedDaemonReload'), 'no');
  assert.equal(unit(name, 'UnitFileState'), 'static');
  const value = bytes(file);
  assert.deepEqual(value, bytes(join(hostPaths.code, 'infra/services', name)));
  return value;
}
function objectIdentity(kind, uid, connectorUid, phase, owned) {
  const file = kind === 'directory' ? runtime : runtime + '/origin.sock';
  const st = lstatSync(file, { bigint: true });
  assert.equal(realpathSync(file), file);
  assert.ok(kind === 'directory' ? st.isDirectory() : st.isSocket());
  assert.equal(st.uid, BigInt(uid));
  const observed = {
    mode: Number(st.mode & 0o7777n),
    acl: run('/usr/bin/getfacl', ['-cpn', '--', file]),
  };
  // Partial preparation can have baseline or exact granted ACLs. The
  // owned resource adapter independently verifies durable grant records.
  aclTransition(
    kind,
    connectorUid,
    observed,
    phase === 'monitor' ? 'monitor' : owned ? 'cleanup' : 'grant',
  );
  return { dev: st.dev.toString(), ino: st.ino.toString() };
}

export function validateCollectedVpsAdmission(input, state, now = Date.now()) {
  const { approval, context, vps, identity, bootApproval, review, phase, connectorId } = input;
  validateVpsEdgeContext(context, vps, identity, bootApproval, review, now);
  validateVpsConnectorLease(approval, context, bootApproval, phase, now);
  if (state) {
    assert.deepEqual(state.context, context);
    assert.equal(state.approvalSha256, digest(approval));
    assert.deepEqual(state.bootApproval, bootApproval);
    assert.ok(now < Date.parse(state.deadlineAt));
  } else assert.equal(phase, 'launch');
  if (phase === 'launch') assert.equal(connectorId, undefined);
  else assert.match(connectorId, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  return input;
}

function currentApproval() {
  if (exists(path(activeName))) {
    const state = readTrustedVpsGuardianOwnership();
    assert.equal(exists(path(approvalName)), false);
    return { state, approval: read('vps-connector-consumed-' + state.approvalId + '.json') };
  }
  assertVpsConnectorQuiescent({ allowPendingApproval: true });
  return { state: undefined, approval: read(approvalName) };
}

function assertGuardian(invocation) {
  assert.equal(unit(guardianUnit, 'ActiveState'), 'active');
  assert.equal(unit(guardianUnit, 'MainPID'), String(process.pid));
  assert.equal(unit(guardianUnit, 'InvocationID'), invocation);
  assert.match(invocation, /^[a-f0-9]{32}$/);
  assert.notEqual(invocation, '0'.repeat(32));
}

export function collectTrustedVpsAdmission(invocation, phase, connectorId) {
  verifyTrustedHomePaths();
  assertLegacyVpsDatabaseMode();
  assertGuardian(invocation);
  const { state, approval } = currentApproval();
  if (state) assert.equal(state.guardianInvocation, invocation);
  verifyOwnedPath('/etc/machine-id', 'file');
  const identity = observeVpsIdentity();
  const vps = read(vpsReceiptName);
  const bootApproval = read(vpsBootApprovalName);
  const record = validateVpsBootApproval(bootApproval, vps, identity);
  for (const name of ['local-acceptance.json', labReceiptName])
    assert.equal(exists(path(name)), false);
  const review = JSON.parse(
    privateBytes(path('connector-access-review.json'), 32768).toString('utf8'),
  );
  const connectorUid = Number(run('/usr/bin/id', ['-u', 'ovranto-tunnel']));
  const gid = run('/usr/bin/id', ['-g', 'ovranto-tunnel']);
  assert.match(gid, /^[1-9][0-9]*$/);
  assert.equal(run('/usr/bin/id', ['-G', 'ovranto-tunnel']), gid);
  const tunnelToken = privateBytes('/etc/ovranto/tunnel-credentials/token', 4096);
  verifyConnectorToken(tunnelToken.toString('utf8').trim(), review);
  const config = bytes('/etc/ovranto/staging-home-edge/Caddyfile');
  assert.deepEqual(config, bytes(join(hostPaths.code, 'infra/proxy/Caddyfile.staging-home')));
  const ca = bytes('/etc/ovranto/staging-home-edge/origin-ca.crt');
  const originalCa = '/var/lib/ovranto-vps-edge/caddy/pki/authorities/local/root.crt';
  const st = lstatSync(originalCa);
  assert.ok(
    st.isFile() &&
      !st.isSymbolicLink() &&
      st.uid === record.caddyUid &&
      st.size > 0 &&
      st.size <= 32768,
  );
  assert.equal(realpathSync(originalCa), originalCa);
  assert.deepEqual(ca, readFileSync(originalCa));
  const connectorConfig = bytes('/etc/ovranto/staging-home-edge/connector.yml');
  assert.deepEqual(connectorConfig, Buffer.from('{}\n'));
  verifyOwnedPath('/usr/bin/cloudflared', 'executable');
  const context = {
    receiptSha256: vpsReceiptDigest(vps),
    bootApprovalSha256: digest(bootApproval),
    machineIdSha256: identity.machineIdSha256,
    bootId: identity.bootId,
    reviewSha256: digest(review),
    firewallSha256: record.firewallSha256,
    // Expected version is independently checked by the Cloudflare audit.
    configurationVersion: approval.context.configurationVersion,
    edgeInvocation: unit(origin, 'InvocationID'),
    directory: objectIdentity('directory', record.caddyUid, connectorUid, phase, Boolean(state)),
    socket: objectIdentity('socket', record.caddyUid, connectorUid, phase, Boolean(state)),
    caddyUid: Number(run('/usr/bin/id', ['-u', 'caddy'])),
    connectorUid,
    caSha256: sha(ca),
    edgeConfigSha256: sha(config),
    edgeUnitSha256: sha(installed(origin)),
    connectorUnitSha256: sha(installed(workerUnit)),
    guardianUnitSha256: sha(installed(guardianUnit)),
    guardianCodeSha256: sha(
      bytes(join(hostPaths.code, 'scripts/staging-vps-connector-guardian.mjs'), 256 * 1024),
    ),
    workerGateSha256: sha(
      bytes(join(hostPaths.code, 'scripts/staging-vps-worker-gate.mjs'), 128 * 1024),
    ),
    connectorBinarySha256: sha(bytes('/usr/bin/cloudflared', 128 * 1024 * 1024)),
    connectorConfigSha256: sha(connectorConfig),
    portPolicySha256: sha(vpsPortRules(connectorUid)),
    tokenSha256: sha(tunnelToken),
  };
  tunnelToken.fill(0);
  const guard = () => {
    assertLegacyVpsDatabaseMode();
    assertGuardian(invocation);
    assert.deepEqual(currentApproval(), { state, approval });
    assert.deepEqual(observeVpsIdentity(), identity);
    assert.deepEqual(read(vpsReceiptName), vps);
    assert.deepEqual(read(vpsBootApprovalName), bootApproval);
    validateVpsConnectorLease(approval, context, bootApproval, phase);
    if (state) assert.ok(Date.now() < Date.parse(state.deadlineAt));
  };
  guard();
  const recovery = readVpsRecoveryEvidence(vps, identity, {
    guard,
    verifyPath: verifyOwnedPath,
    privateDirectory: hostPaths.private,
  });
  const input = {
    approval,
    context,
    vps,
    identity,
    bootApproval,
    review,
    recovery,
    phase,
    connectorId,
  };
  validateCollectedVpsAdmission(input, state);
  verifyVpsRuntimeContext(
    state ?? {
      context,
      bootApproval,
      guardianInvocation: invocation,
      deadlineAt: new Date(
        Math.min(Date.parse(approval.leaseUntil), Date.now() + pilotMaxMs),
      ).toISOString(),
    },
    guard,
  );
  if (phase === 'launch') assertTrustedVpsWorkerClosed();
  else assert.equal(observeTrustedVpsWorker(state), connectorId);
  guard();
  return input;
}

// Shared bounded HTTP transport for both existing read-only readers.
// Limit the total audit window and requests, not only each response.
export function createAdmissionCloudReaders(
  review,
  version,
  token,
  { fetcher = fetch, deadline = AbortSignal.timeout(45000) } = {},
) {
  let calls = 0;
  const bounded = async (url, options) => {
    assert.ok(++calls <= 20);
    deadline.throwIfAborted();
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    const signal = AbortSignal.any([deadline, options.signal]);
    const response = await fetcher(url, { ...options, signal });
    assert.equal(response.ok, true);
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        signal.throwIfAborted();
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
    signal.throwIfAborted();
    return new Response(Buffer.concat(chunks), { status: 200 });
  };
  const get = cloudflareReader(token, bounded);
  const replica = createVpsReplicaReader(
    { ...review, configurationVersion: version },
    token,
    bounded,
  );
  return {
    get: async (path) => {
      assert.ok(path.startsWith('/accounts/' + review.accountId + '/'));
      if (path.includes('/cfd_tunnel/'))
        assert.equal(
          path,
          '/accounts/' + review.accountId + '/cfd_tunnel/' + review.tunnelId + '/configurations',
        );
      return get(path);
    },
    observeReplicas: replica,
  };
}

// Candidate only. The static unit has a false ExecStartPre; this entrypoint
// additionally refuses a direct launch outside its exact systemd invocation.
async function runLocal() {
  verifyTrustedHomePaths();
  const invocation = unit(guardianUnit, 'InvocationID');
  assertGuardian(invocation);
  let stopping = false,
    readers,
    latest;
  const stopRequested = () =>
    stopping ||
    run('/usr/bin/systemctl', ['list-jobs', '--no-legend', '--no-pager', '--plain'])
      .split('\n')
      .some((line) => {
        const fields = line.trim().split(/\s+/);
        return fields[1] === guardianUnit && fields[2] === 'stop';
      });
  process.on('SIGTERM', () => {
    stopping = true;
  });
  process.on('SIGINT', () => {
    stopping = true;
  });
  const controller = {
    collectAdmission: (phase, id) => {
      latest = collectTrustedVpsAdmission(invocation, phase, id);
      const token = privateBytes(path('connector-access-read-token'), 1024);
      try {
        readers = createAdmissionCloudReaders(
          latest.review,
          latest.context.configurationVersion,
          token.toString('utf8').trim(),
        );
      } finally {
        token.fill(0);
      }
      return latest;
    },
    get: async (...args) => readers.get(...args),
    observeReplicas: async (...args) => readers.observeReplicas(...args),
    assertLocal: (state, phase, id) => {
      assertGuardian(invocation);
      const current = currentApproval();
      assert.deepEqual(current.state, state);
      assert.deepEqual(current.approval, latest.approval);
      assert.deepEqual(read(vpsBootApprovalName), latest.bootApproval);
      assert.deepEqual(read(vpsReceiptName), latest.vps);
      assert.deepEqual(observeVpsIdentity(), latest.identity);
      assert.equal(unit(origin, 'ActiveState'), 'active');
      assert.equal(unit(origin, 'InvocationID'), latest.context.edgeInvocation);
      validateVpsConnectorLease(current.approval, latest.context, latest.bootApproval, phase);
      if (phase === 'monitor') assert.equal(observeTrustedVpsWorker(state), id);
      else assertTrustedVpsWorkerClosed();
    },
    startWorker: (state) => {
      assertGuardian(invocation);
      assert.equal(stopRequested(), false);
      const { approval } = currentApproval();
      validateVpsWorkerReady(read(readyName), state, approval);
      assert.equal(exists(path(startedName)), false);
      assertTrustedVpsWorkerStopped(state);
      // ExecStartPre independently takes the operation lock.
      run('/usr/bin/systemctl', ['start', workerUnit], 35000);
    },
    observeWorker: observeTrustedVpsWorker,
    stopWorker: stopTrustedVpsWorker,
    assertWorkerStopped: assertTrustedVpsWorkerStopped,
    assertStoppedSync: assertTrustedVpsWorkerStopped,
    wait: delay,
    stopRequested,
  };
  return runTrustedVpsGuardian(controller, invocation);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.deepEqual(process.argv.slice(2), ['run-local']);
    await runLocal();
    process.stdout.write('VPS Guardian session completed; no production authorization.\n');
  } catch {
    process.stderr.write('VPS Guardian session rejected; inspect state manually.\n');
    process.exitCode = 1;
  }
}
