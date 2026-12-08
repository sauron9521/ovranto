// Bounded, explicitly approved owner-only synthetic live pilot. No automatic boot start.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  lstatSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  openSync,
  closeSync,
  fsyncSync,
  constants,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate as yieldTurn, setTimeout as delay } from 'node:timers/promises';
import {
  hostPaths,
  verifyTrustedHomePaths,
  verifyOwnedPath,
  withExclusiveHomeLock,
} from './staging-home-executor.mjs';
import {
  firewallDigest,
  validateRunningAcceptance,
  readLocalAcceptance,
  writeLocalAcceptance,
} from './staging-home-acceptance.mjs';
import { createTrustedIsolationCommands } from './staging-home-isolation.mjs';
import { vmLabReceiptDigest } from './staging-vm-lifecycle-policy.mjs';
import {
  reviewLiveConnectorBase,
  verifyCurrentConnectorCloud,
} from './staging-vm-connector-approval.mjs';
import {
  createLiveConnectorApproval,
  consumeLiveConnectorApproval,
  validateLiveConnectorApproval,
  validateLiveConnectorContext,
  liveConnectorApprovalName,
  liveConnectorConfirmation,
} from './staging-vm-live-connector-approval.mjs';
import {
  connectorPortRules,
  connectorTableSnapshot,
  connectorTable,
} from './staging-vm-connector-ports.mjs';
import {
  edgeIps,
  egressIps,
  verifyBpfAttachment,
  verifyCandidateUnit,
} from './staging-vm-connector-egress.mjs';
import {
  aclTransition,
  aclContract,
  rehearsalFailureCategory,
} from './staging-vm-connector-lifecycle.mjs';
import { verifyConnectorPortPolicy } from './staging-vm-live-connector-policy.mjs';

export const guardianUnit = 'ovranto-vm-lab-connector-guardian.service';
export const liveWorkerUnit = 'ovranto-vm-lab-live-connector.service';
const edge = 'ovranto-vm-lab-private-edge.service';
const activeName = 'vm-lab-live-connector-active.json',
  firewallName = 'vm-lab-live-connector-firewall.json',
  startedName = 'vm-lab-live-connector-worker-started.json',
  readyName = 'vm-lab-live-connector-worker-ready.json';
const config = '/etc/ovranto/staging-home-edge/connector.yml';
const runtime = '/run/ovranto-staging-home-edge',
  socket = runtime + '/origin.sock';
const codePath = join(hostPaths.code, 'scripts/staging-vm-live-connector-guardian.mjs');
const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
const path = (name) => join(hostPaths.private, name);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const exact = (x, keys) => assert.deepEqual(Object.keys(x).sort(), [...keys].sort());
const invocationPattern = /^[a-f0-9]{32}$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function invocation(value) {
  assert.match(value, invocationPattern);
  assert.notEqual(value, '0'.repeat(32));
  return value;
}
function run(binary, args, timeout = 10000) {
  verifyOwnedPath(binary, 'executable');
  return execFileSync(binary, args, {
    env,
    timeout,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
const unit = (name, property) =>
  run('/usr/bin/systemctl', ['show', '--property=' + property, '--value', name]);
function exists(file) {
  try {
    lstatSync(file);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}
function absent(file) {
  assert.equal(exists(file), false);
}
function trustedBytes(file, limit = 32768) {
  verifyOwnedPath(file, 'file');
  const st = lstatSync(file);
  assert.ok(st.size > 0 && st.size <= limit);
  return readFileSync(file);
}
function readState(name) {
  return readLocalAcceptance(path(name), verifyOwnedPath);
}
function syncPrivate() {
  const fd = openSync(hostPaths.private, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function requireClosed(name) {
  assert.equal(unit(name, 'ActiveState'), 'inactive');
  assert.ok(['', '0'].includes(unit(name, 'MainPID')));
  assert.ok(['', '0'].includes(unit(name, 'ControlPID')));
}
function processIds() {
  verifyOwnedPath('/usr/bin/pgrep', 'executable');
  const r = spawnSync('/usr/bin/pgrep', ['-x', 'cloudflared'], {
    env,
    timeout: 5000,
    encoding: 'utf8',
  });
  assert.ok(!r.error && [0, 1].includes(r.status));
  if (r.status === 1) return [];
  return r.stdout
    .trim()
    .split('\n')
    .map((p) => {
      assert.match(p, /^[1-9][0-9]*$/);
      return p;
    });
}
function identityGuard(context) {
  verifyTrustedHomePaths();
  assert.equal(readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(), context.bootId);
  assert.equal(
    readFileSync('/sys/class/dmi/id/product_uuid', 'utf8').trim().toLowerCase(),
    context.uuid,
  );
  assert.equal(unit('cloudflared.service', 'ActiveState'), 'inactive');
  assert.equal(unit('ovranto-vm-lab-connector.service', 'ActiveState'), 'inactive');
  assert.equal(unit('ovranto-vm-lab-connector-rehearsal.service', 'ActiveState'), 'inactive');
  assert.equal(
    unit('ovranto-vm-lab-connector-rehearsal-worker.service', 'ActiveState'),
    'inactive',
  );
}
function edgeGuard(context) {
  identityGuard(context);
  assert.equal(unit(edge, 'ActiveState'), 'active');
  assert.equal(unit(edge, 'InvocationID'), context.edgeInvocation);
  assert.equal(unit('docker.service', 'ActiveState'), 'active');
  assert.equal(unit('caddy.service', 'LoadState'), 'masked');
  assert.equal(unit('caddy.service', 'ActiveState'), 'inactive');
  checkBpf(edge);
}
function installedUnit(name) {
  const installed = '/etc/systemd/system/' + name;
  const bytes = trustedBytes(installed);
  assert.deepEqual(bytes, trustedBytes(join(hostPaths.code, 'infra/services', name)));
  assert.equal(unit(name, 'FragmentPath'), installed);
  assert.equal(unit(name, 'DropInPaths'), '');
  assert.equal(unit(name, 'NeedDaemonReload'), 'no');
  assert.equal(unit(name, 'UnitFileState'), 'static');
  return bytes;
}
export function verifyLiveWorkerUnit(text, candidate) {
  verifyCandidateUnit(candidate);
  const expected = candidate
    .split('\n')
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map(
      (l) =>
        ({
          'Description=OVRANTO bounded VM lab Cloudflare connector candidate':
            'Description=OVRANTO bounded VM live Cloudflare connector',
          'Requisite=ovranto-vm-lab-private-edge.service docker.service':
            'Requisite=' + guardianUnit + ' ' + edge + ' docker.service',
          'After=ovranto-vm-lab-private-edge.service docker.service network-online.target':
            'After=' + guardianUnit + ' ' + edge + ' docker.service',
          'PartOf=ovranto-vm-lab-private-edge.service docker.service':
            'PartOf=' +
            guardianUnit +
            ' ' +
            edge +
            ' docker.service\nBindsTo=' +
            guardianUnit +
            '\nAssertPathExists=/etc/ovranto/staging-home/' +
            readyName,
          'ExecStartPre=/usr/bin/false':
            'ExecStartPre=+/usr/local/bin/node ' + codePath + ' worker-gate',
          'RuntimeMaxSec=900': 'RuntimeMaxSec=780',
          'TimeoutStartSec=60s': 'TimeoutStartSec=30s',
          'TimeoutStopSec=15s': 'TimeoutStopSec=15s\nKillMode=control-group',
        })[l] ?? l.replace('--config /dev/null', '--config ' + config),
    )
    .join('\n')
    .split('\n');
  assert.ok(!/[\r\x00]/.test(text) && text.split('\n').every((l) => !l.trimEnd().endsWith('\\')));
  assert.deepEqual(
    text.split('\n').filter((l) => l !== '' && !l.startsWith('#')),
    expected,
  );
}
export function verifyGuardianUnit(text) {
  const lines = text.split('\n');
  assert.ok(!/[\r\x00]/.test(text) && lines.every((l) => !l.trimEnd().endsWith('\\')));
  assert.deepEqual(
    lines.filter((l) => l !== '' && !l.startsWith('#')),
    [
      '[Unit]',
      'Description=OVRANTO bounded VM live connector guardian',
      'Requisite=' + edge + ' docker.service',
      'After=' + edge + ' docker.service',
      'PartOf=' + edge + ' docker.service',
      'AssertPathExists=/etc/ovranto/staging-home/' + liveConnectorApprovalName,
      '[Service]',
      'Type=exec',
      'User=root',
      'Group=root',
      'Environment=PATH=/usr/bin:/bin',
      'Environment=LANG=C',
      'Environment=LC_ALL=C',
      'UnsetEnvironment=NODE_OPTIONS NODE_PATH HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy DOCKER_HOST DOCKER_CONTEXT',
      'ExecStart=/usr/local/bin/node ' + codePath + ' run-local',
      'ExecStopPost=/usr/local/bin/node ' + codePath + ' cleanup-local',
      'Restart=no',
      'RuntimeMaxSec=900',
      'TimeoutStopSec=45s',
      'KillMode=mixed',
      'UMask=0077',
      'ProtectHome=true',
      'PrivateTmp=true',
      'NoNewPrivileges=true',
    ],
  );
}
function launchContext(base) {
  const guardian = installedUnit(guardianUnit);
  const worker = installedUnit(liveWorkerUnit);
  verifyGuardianUnit(guardian.toString('utf8'));
  const candidate = trustedBytes(
    join(hostPaths.code, 'infra/services/ovranto-vm-lab-connector.service'),
  );
  verifyLiveWorkerUnit(worker.toString('utf8'), candidate.toString('utf8'));
  assert.equal(sha(candidate), base.connectorUnitSha256);
  assert.equal(unit(guardianUnit, 'User'), 'root');
  assert.equal(unit(guardianUnit, 'KillMode'), 'mixed');
  assert.equal(unit(guardianUnit, 'Restart'), 'no');
  assert.equal(unit(liveWorkerUnit, 'User'), 'ovranto-tunnel');
  assert.equal(unit(liveWorkerUnit, 'Group'), 'ovranto-tunnel');
  assert.equal(unit(liveWorkerUnit, 'KillMode'), 'control-group');
  assert.equal(unit(liveWorkerUnit, 'Restart'), 'no');
  const cfg = trustedBytes(config);
  assert.deepEqual(cfg, Buffer.from('{}\n'));
  assert.deepEqual(
    cfg,
    trustedBytes(join(hostPaths.code, 'infra/services/ovranto-vm-lab-live-connector.yml')),
  );
  const code = trustedBytes(codePath, 128 * 1024);
  const policyCode = trustedBytes(
    join(hostPaths.code, 'scripts/staging-vm-live-connector-policy.mjs'),
  );
  // Both entry points are in this exact guardian module. Bind policy parser as part of the gate digest.
  const result = {
    connectorContext: base,
    guardianUnitSha256: sha(guardian),
    guardianCodeSha256: sha(code),
    workerUnitSha256: sha(worker),
    workerGateSha256: sha(Buffer.concat([code, policyCode])),
    workerConfigSha256: sha(cfg),
    portPolicySha256: sha(connectorPortRules(base.connectorUid, edgeIps, egressIps)),
  };
  validateLiveConnectorContext(result);
  return result;
}
async function collect(inGuardian) {
  verifyTrustedHomePaths();
  const base = await reviewLiveConnectorBase(inGuardian);
  return launchContext(base);
}
export function validateActiveState(state, approval) {
  exact(state, [
    'schemaVersion',
    'approvalId',
    'guardianInvocation',
    'startedAt',
    'deadlineAt',
    'context',
  ]);
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.approvalId, approval.approvalId);
  invocation(state.guardianInvocation);
  validateLiveConnectorApproval(approval, state.context, Date.parse(state.startedAt));
  const start = Date.parse(state.startedAt),
    end = Date.parse(state.deadlineAt);
  assert.equal(new Date(start).toISOString(), state.startedAt);
  assert.equal(new Date(end).toISOString(), state.deadlineAt);
  assert.equal(end - start, 780000);
}
function activeState() {
  const state = readState(activeName);
  assert.match(state.approvalId, uuidPattern);
  const approval = readState('vm-lab-live-connector-consumed-' + state.approvalId + '.json');
  validateActiveState(state, approval);
  return state;
}
function activeGuardian(state) {
  assert.equal(unit(guardianUnit, 'ActiveState'), 'active');
  assert.equal(unit(guardianUnit, 'InvocationID'), state.guardianInvocation);
  assert.match(unit(guardianUnit, 'MainPID'), /^[1-9][0-9]*$/);
  assert.ok(Date.now() < Date.parse(state.deadlineAt));
}
function observedAcl(kind, base) {
  const file = kind === 'directory' ? runtime : socket;
  if (!exists(file)) return null;
  const st = lstatSync(file, { bigint: true });
  assert.equal(realpathSync(file), file);
  assert.ok(kind === 'directory' ? st.isDirectory() : st.isSocket());
  assert.equal(st.uid, BigInt(base.caddyUid));
  assert.deepEqual({ dev: st.dev.toString(), ino: st.ino.toString() }, base[kind]);
  return { mode: Number(st.mode & 0o7777n), acl: run('/usr/bin/getfacl', ['-cpn', '--', file]) };
}
function changeAcl(kind, base, phase) {
  const file = kind === 'directory' ? runtime : socket;
  const c = aclContract(kind, base.connectorUid);
  const action = aclTransition(kind, base.connectorUid, observedAcl(kind, base), phase);
  if (action === 'grant') {
    run('/usr/bin/setfacl', ['-m', 'u:' + base.connectorUid + ':' + c.entry, '--', file]);
    assert.deepEqual(observedAcl(kind, base), { mode: c.grantedMode, acl: c.granted });
  }
  if (action === 'revoke') {
    run('/usr/bin/setfacl', ['-b', '--', file]);
    assert.deepEqual(observedAcl(kind, base), { mode: c.baselineMode, acl: c.baseline });
  }
}
function commands(base, closed = false) {
  return createTrustedIsolationCommands({
    guard: () => (closed ? identityGuard(base) : edgeGuard(base)),
    verifyPath: verifyOwnedPath,
    paths: hostPaths,
  });
}
function tablePresent() {
  const rows = JSON.parse(run('/usr/sbin/nft', ['-j', 'list', 'tables'])).nftables;
  assert.ok(Array.isArray(rows));
  return rows.some((r) => r.table?.family === 'inet' && r.table?.name === connectorTable);
}
function policy(base) {
  const output = run('/usr/sbin/nft', ['-j', '-nn', 'list', 'table', 'inet', connectorTable]);
  verifyConnectorPortPolicy(output, base.connectorUid, edgeIps, egressIps);
  return connectorTableSnapshot(output).policy;
}
function appFirewall(base) {
  assert.equal(
    firewallDigest(
      run('/usr/sbin/nft', ['-j', '-s', 'list', 'table', 'inet', 'ovranto_staging_home']),
    ),
    base.firewallSha256,
  );
}
function validateFirewall(state) {
  const record = readState(firewallName);
  exact(record, ['schemaVersion', 'approvalId', 'policySha256']);
  assert.equal(record.schemaVersion, 1);
  assert.equal(record.approvalId, state.approvalId);
  assert.equal(record.policySha256, sha(policy(state.context.connectorContext)));
}
function verifyCredentials(base) {
  assert.equal(
    sha(trustedBytes('/usr/bin/cloudflared', 128 * 1024 * 1024)),
    base.connectorBinarySha256,
  );
  const token = '/etc/ovranto/tunnel-credentials/token';
  assert.equal(lstatSync(token).mode & 0o7777, 0o600);
  assert.equal(sha(trustedBytes(token, 4096)), base.tunnelTokenSha256);
  assert.equal(sha(trustedBytes('/etc/ovranto/staging-home-edge/origin-ca.crt')), base.caSha256);
  assert.equal(sha(trustedBytes('/etc/ovranto-vm-lab-edge/Caddyfile')), base.edgeConfigSha256);
}
function verifyAcceptedRuntime(base) {
  const lab = readState('vm-lab-acceptance.json');
  assert.equal(vmLabReceiptDigest(lab), base.receiptSha256);
  const marker = '/run/ovranto-vm-lab/docker-boot-approved';
  assert.equal(lstatSync(marker).mode & 0o7777, 0o600);
  assert.equal(trustedBytes(marker, 128).toString('utf8').trim(), base.bootId);
  const cmd = commands(base);
  const network = cmd.network();
  validateRunningAcceptance(
    lab.receipt,
    network,
    cmd.containers(),
    cmd.volumes(),
    cmd.links('br-' + network.Id.slice(0, 12)),
    firewallDigest(cmd.readRules()),
    cmd.caddyUid(),
  );
}
function verifyResources(state) {
  const base = state.context.connectorContext;
  edgeGuard(base);
  activeGuardian(state);
  assert.deepEqual(activeState(), state);
  assert.deepEqual(launchContext(base), state.context);
  appFirewall(base);
  validateFirewall(state);
  for (const kind of ['directory', 'socket'])
    assert.equal(
      aclTransition(kind, base.connectorUid, observedAcl(kind, base), 'monitor'),
      'valid',
    );
}
function checkBpf(name) {
  verifyBpfAttachment(
    run('/usr/sbin/bpftool', ['-j', 'cgroup', 'show', '/sys/fs/cgroup/system.slice/' + name]),
  );
}
export function createWorkerReady(state, now = Date.now()) {
  assert.ok(Number.isSafeInteger(now));
  assert.ok(now >= Date.parse(state.startedAt) && now + 30000 < Date.parse(state.deadlineAt));
  return {
    schemaVersion: 1,
    approvalId: state.approvalId,
    guardianInvocation: state.guardianInvocation,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30000).toISOString(),
  };
}
export function validateWorkerReady(record, state, now = Date.now()) {
  exact(record, ['schemaVersion', 'approvalId', 'guardianInvocation', 'issuedAt', 'expiresAt']);
  const issued = Date.parse(record.issuedAt);
  assert.deepEqual(record, createWorkerReady(state, issued));
  assert.ok(Number.isSafeInteger(now) && issued <= now && now < Date.parse(record.expiresAt));
}
function workerMarker(state, workerInvocation) {
  return {
    schemaVersion: 1,
    approvalId: state.approvalId,
    guardianInvocation: state.guardianInvocation,
    workerInvocation: invocation(workerInvocation),
  };
}
// systemd 255 on the accepted VM uses a root-owned, read-only tmpfs and
// named-user POSIX ACLs. Group mode bits are the ACL mask, not group access.
// Reject unobserved layouts rather than relaxing the credential boundary.
export function validateLoadedCredentialLayout(directory, uid, dir, file, dirAcl, fileAcl, mount) {
  assert.ok(Number.isSafeInteger(uid) && uid > 0);
  assert.ok(dir.isDirectory() && !dir.isSymbolicLink() && dir.nlink === 2);
  assert.ok(file.isFile() && !file.isSymbolicLink() && file.nlink === 1);
  assert.ok(file.size > 0 && file.size <= 4096);
  for (const st of [dir, file]) {
    assert.equal(st.uid, 0);
    assert.equal(st.gid, 0);
  }
  assert.equal(dir.mode & 0o7777, 0o550);
  assert.equal(file.mode & 0o7777, 0o440);
  assert.equal(dirAcl, `user::r-x\nuser:${uid}:r-x\ngroup::---\nmask::r-x\nother::---`);
  assert.equal(fileAcl, `user::r--\nuser:${uid}:r--\ngroup::---\nmask::r--\nother::---`);
  const mounts = JSON.parse(mount).filesystems;
  assert.ok(Array.isArray(mounts) && mounts.length === 1);
  const entry = mounts[0];
  exact(entry, ['target', 'fstype', 'options']);
  assert.equal(entry.target, directory);
  assert.equal(entry.fstype, 'tmpfs');
  const options = entry.options.split(',');
  for (const required of ['ro', 'nosuid', 'nodev', 'noexec', 'nosymfollow', 'noswap'])
    assert.ok(options.includes(required));
  for (const forbidden of ['rw', 'suid', 'dev', 'exec', 'symfollow', 'swap'])
    assert.ok(!options.includes(forbidden));
}
export function verifyLoadedCredential(directory, uid, digest) {
  assert.equal(process.env.CREDENTIALS_DIRECTORY, directory);
  const loaded = directory + '/tunnel-token';
  assert.equal(realpathSync(directory), directory);
  assert.equal(realpathSync(loaded), loaded);
  validateLoadedCredentialLayout(
    directory,
    uid,
    lstatSync(directory),
    lstatSync(loaded),
    run('/usr/bin/getfacl', ['-cpn', '--', directory]),
    run('/usr/bin/getfacl', ['-cpn', '--', loaded]),
    run('/usr/bin/findmnt', ['-J', '-T', loaded, '-o', 'TARGET,FSTYPE,OPTIONS']),
  );
  assert.equal(sha(readFileSync(loaded)), digest);
}
async function gate() {
  verifyTrustedHomePaths();
  await withExclusiveHomeLock(hostPaths.lock, async () => {
    const state = activeState();
    absent(path(startedName));
    const ready = readState(readyName);
    validateWorkerReady(ready, state);
    assert.equal(unit(liveWorkerUnit, 'ActiveState'), 'activating');
    assert.equal(unit(liveWorkerUnit, 'ControlPID'), String(process.pid));
    assert.equal(unit(liveWorkerUnit, 'ControlGroup'), '/system.slice/' + liveWorkerUnit);
    verifyResources(state);
    verifyCredentials(state.context.connectorContext);
    verifyLoadedCredential(
      '/run/credentials/' + liveWorkerUnit,
      state.context.connectorContext.connectorUid,
      state.context.connectorContext.tunnelTokenSha256,
    );
    assert.deepEqual(processIds(), []);
    checkBpf(liveWorkerUnit);
    validateWorkerReady(ready, state);
    writeLocalAcceptance(
      path(startedName),
      workerMarker(state, unit(liveWorkerUnit, 'InvocationID')),
    );
    unlinkSync(path(readyName));
    syncPrivate();
    console.log('LIVE_CONNECTOR_WORKER_GATE_PASS');
  });
}
export function hasGuardianStopJob(output) {
  return output.split('\n').some((line) => {
    const [id, name, type, state, ...extra] = line.trim().split(/\s+/);
    return (
      /^[1-9][0-9]*$/.test(id) &&
      name === guardianUnit &&
      type === 'stop' &&
      ['waiting', 'running'].includes(state) &&
      !extra.length
    );
  });
}
class RequestedStop extends Error {}
let stopping = false,
  phase = 'startup';
function stopRequested() {
  return (
    stopping ||
    hasGuardianStopJob(
      run('/usr/bin/systemctl', ['list-jobs', '--no-legend', '--no-pager', '--plain']),
    )
  );
}
async function checkpoint() {
  await yieldTurn();
  if (stopRequested()) throw new RequestedStop();
}
async function monitor(state) {
  await checkpoint();
  try {
    assert.equal(unit(liveWorkerUnit, 'ActiveState'), 'active');
    const id = invocation(unit(liveWorkerUnit, 'InvocationID'));
    assert.deepEqual(readState(startedName), workerMarker(state, id));
    absent(path(readyName));
    const pid = unit(liveWorkerUnit, 'MainPID');
    assert.match(pid, /^[1-9][0-9]*$/);
    assert.deepEqual(processIds(), [pid]);
    assert.equal(realpathSync('/proc/' + pid + '/exe'), '/usr/bin/cloudflared');
    assert.equal(unit(liveWorkerUnit, 'ControlGroup'), '/system.slice/' + liveWorkerUnit);
    checkBpf(liveWorkerUnit);
  } catch (error) {
    await yieldTurn();
    if (
      stopRequested() &&
      ['inactive', 'deactivating'].includes(unit(liveWorkerUnit, 'ActiveState'))
    )
      throw new RequestedStop();
    throw error;
  }
  verifyResources(state);
}
async function prepare() {
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    phase = 'review';
    assert.equal(unit(guardianUnit, 'MainPID'), String(process.pid));
    requireClosed(liveWorkerUnit);
    assert.deepEqual(processIds(), []);
    const context = await collect(true);
    await checkpoint();
    const base = context.connectorContext;
    const now = Date.now();
    const approval = consumeLiveConnectorApproval(hostPaths.private, context, now);
    const state = {
      schemaVersion: 1,
      approvalId: approval.approvalId,
      guardianInvocation: invocation(unit(guardianUnit, 'InvocationID')),
      startedAt: new Date(now).toISOString(),
      deadlineAt: new Date(now + 780000).toISOString(),
      context,
    };
    validateActiveState(state, approval);
    writeLocalAcceptance(path(activeName), state);
    phase = 'resources';
    const cmd = commands(base);
    const rules = connectorPortRules(base.connectorUid, edgeIps, egressIps);
    assert.equal(sha(rules), context.portPolicySha256);
    assert.equal(tablePresent(), false);
    cmd.checkRules(rules);
    assert.equal(tablePresent(), false);
    cmd.applyRules(rules);
    writeLocalAcceptance(path(firewallName), {
      schemaVersion: 1,
      approvalId: state.approvalId,
      policySha256: sha(policy(base)),
    });
    await checkpoint();
    changeAcl('directory', base, 'grant');
    changeAcl('socket', base, 'grant');
    verifyResources(state);
    verifyCredentials(base);
    return state;
  });
}
async function cleanup() {
  verifyTrustedHomePaths();
  installedUnit(guardianUnit);
  await withExclusiveHomeLock(hostPaths.lock, async () => {
    if (!exists(path(activeName))) {
      absent(path(firewallName));
      absent(path(startedName));
      absent(path(readyName));
      requireClosed(liveWorkerUnit);
      assert.deepEqual(processIds(), []);
      assert.equal(tablePresent(), false);
      return;
    }
    const state = activeState(),
      base = state.context.connectorContext;
    identityGuard(base);
    if (unit(liveWorkerUnit, 'ActiveState') !== 'inactive')
      run('/usr/bin/systemctl', ['stop', liveWorkerUnit], 20000);
    requireClosed(liveWorkerUnit);
    assert.deepEqual(processIds(), []);
    if (exists(path(readyName))) {
      const ready = readState(readyName);
      validateWorkerReady(ready, state, Date.parse(ready.issuedAt));
    }
    if (exists(path(startedName))) {
      const marker = readState(startedName);
      assert.deepEqual(marker, workerMarker(state, marker.workerInvocation));
    }
    for (const kind of ['socket', 'directory']) changeAcl(kind, base, 'cleanup');
    if (tablePresent()) {
      validateFirewall(state);
      commands(base, true).applyRules('delete table inet ' + connectorTable + '\n');
      assert.equal(tablePresent(), false);
    }
    appFirewall(base);
    for (const name of [readyName, startedName, firewallName, activeName])
      if (exists(path(name))) unlinkSync(path(name));
    syncPrivate();
    console.log('LIVE_CONNECTOR_CLEANUP_PASS');
  });
}
async function auditWhileMonitoring(state) {
  let settled = false,
    failure;
  const pending = verifyCurrentConnectorCloud(state.context.connectorContext).then(
    () => {
      settled = true;
    },
    (error) => {
      failure = error;
      settled = true;
    },
  );
  while (!settled) {
    await monitor(state);
    await Promise.race([pending, delay(1000)]);
  }
  if (failure) throw failure;
  await monitor(state);
}
async function live() {
  process.on('SIGTERM', () => {
    stopping = true;
  });
  process.on('SIGINT', () => {
    stopping = true;
  });
  const monotonicDeadline = performance.now() + 750000;
  let cancelled = false;
  try {
    const state = await prepare();
    await checkpoint();
    phase = 'cloud-before-start';
    await verifyCurrentConnectorCloud(state.context.connectorContext);
    await checkpoint();
    await withExclusiveHomeLock(hostPaths.lock, async () => {
      verifyResources(state);
      verifyCredentials(state.context.connectorContext);
      verifyAcceptedRuntime(state.context.connectorContext);
      absent(path(startedName));
      writeLocalAcceptance(path(readyName), createWorkerReady(state));
    });
    await checkpoint();
    phase = 'worker-start';
    run('/usr/bin/systemctl', ['start', liveWorkerUnit], 35000);
    await monitor(state);
    console.log('LIVE_CONNECTOR_PROCESS_STARTED; external acceptance pending');
    phase = 'monitor';
    let nextAudit = performance.now();
    while (
      performance.now() < monotonicDeadline &&
      Date.now() < Date.parse(state.deadlineAt) - 10000
    ) {
      await monitor(state);
      if (performance.now() >= nextAudit) {
        await auditWhileMonitoring(state);
        verifyCredentials(state.context.connectorContext);
        verifyAcceptedRuntime(state.context.connectorContext);
        nextAudit = performance.now() + 20000;
      }
      await delay(1000);
    }
    console.log('LIVE_CONNECTOR_WINDOW_COMPLETE');
  } catch (error) {
    if (!(error instanceof RequestedStop)) {
      console.error('LIVE_CONNECTOR_STAGE_FAILURE', phase, rehearsalFailureCategory(error));
      throw error;
    }
    cancelled = true;
  } finally {
    phase = 'cleanup';
    await cleanup();
  }
  if (cancelled) console.log('LIVE_CONNECTOR_STOPPED_CLEANLY');
}
async function review(command, confirmation) {
  verifyTrustedHomePaths();
  await withExclusiveHomeLock(hostPaths.lock, async () => {
    const context = await collect(false);
    if (command === 'approve-local') {
      assert.equal(confirmation, liveConnectorConfirmation);
      writeLocalAcceptance(path(liveConnectorApprovalName), createLiveConnectorApproval(context));
      console.log('LIVE_CONNECTOR_APPROVAL_CREATED; not started');
    } else {
      assert.equal(confirmation, undefined);
      console.log('LIVE_CONNECTOR_REVIEW_PASS; not started');
    }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, confirmation, ...extra] = process.argv.slice(2);
  try {
    assert.ok(!extra.length);
    if (['review-local', 'approve-local'].includes(command)) await review(command, confirmation);
    else {
      assert.equal(confirmation, undefined);
      if (command === 'run-local') await live();
      else if (command === 'worker-gate') await gate();
      else {
        assert.equal(command, 'cleanup-local');
        phase = 'stop-post';
        await cleanup();
      }
    }
  } catch (error) {
    console.error('LIVE_CONNECTOR_FAILURE', phase, rehearsalFailureCategory(error));
    if (['run-local', 'cleanup-local'].includes(command)) {
      try {
        run('/usr/bin/systemctl', ['--no-block', 'stop', liveWorkerUnit, edge]);
      } catch {
        /* operator containment */
      }
    }
    process.exitCode = 1;
  }
}
