// Credential-free rehearsal of the owner-approved connector resource lifecycle.
// The real cloudflared candidate remains deliberately non-activatable.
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
  verifyTrustedHomePaths,
  verifyOwnedPath,
  hostPaths,
  withExclusiveHomeLock,
} from './staging-home-executor.mjs';
import {
  readLocalAcceptance,
  writeLocalAcceptance,
  firewallDigest,
} from './staging-home-acceptance.mjs';
import { createTrustedIsolationCommands } from './staging-home-isolation.mjs';
import {
  consumeConnectorApproval,
  validateConnectorContext,
  validateConnectorApproval,
  reviewCurrentConnectorContext,
  verifyCurrentConnectorCloud,
} from './staging-vm-connector-approval.mjs';
import {
  connectorTable,
  connectorPortRules,
  connectorTableSnapshot,
} from './staging-vm-connector-ports.mjs';
import {
  sandboxArgs,
  edgeIps,
  egressIps,
  verifyBpfAttachment,
} from './staging-vm-connector-egress.mjs';
import { offlineProbeArgs, probePaths } from './staging-vm-connector-probe.mjs';
import { verifyConnectorPortPolicy } from './staging-vm-live-connector-policy.mjs';

export const rehearsalUnit = 'ovranto-vm-lab-connector-rehearsal.service';
export const workerUnit = 'ovranto-vm-lab-connector-rehearsal-worker.service';
const edge = 'ovranto-vm-lab-private-edge.service';
const activeName = 'vm-lab-connector-active.json';
const firewallName = 'vm-lab-connector-firewall.json';
const runtime = '/run/ovranto-staging-home-edge';
const socket = runtime + '/origin.sock';
const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
const exact = (x, keys) => assert.deepEqual(Object.keys(x).sort(), [...keys].sort());
const digest = (s) => createHash('sha256').update(s).digest('hex');
const privatePath = (name) => join(hostPaths.private, name);
const baseline = Object.freeze({
  directory: 'user::rwx\ngroup::---\nother::---',
  socket: 'user::-w-\ngroup::---\nother::---',
});
export function aclContract(kind, uid) {
  assert.ok(kind === 'directory' || kind === 'socket');
  assert.ok(Number.isSafeInteger(uid) && uid > 0 && uid < 4294967295);
  const owner = kind === 'directory' ? 'rwx' : '-w-',
    entry = kind === 'directory' ? '--x' : '-w-';
  return {
    baseline: baseline[kind],
    granted: `user::${owner}\nuser:${uid}:${entry}\ngroup::---\nmask::${entry}\nother::---`,
    entry,
    baselineMode: kind === 'directory' ? 0o700 : 0o200,
    grantedMode: kind === 'directory' ? 0o710 : 0o220,
  };
}
export function aclTransition(kind, uid, observed, phase) {
  assert.ok(['grant', 'monitor', 'cleanup'].includes(phase));
  const c = aclContract(kind, uid);
  if (observed === null) {
    assert.equal(phase, 'cleanup');
    return 'absent';
  }
  if (phase === 'grant') {
    assert.equal(observed.acl, c.baseline);
    assert.equal(observed.mode, c.baselineMode);
    return 'grant';
  }
  if (observed.acl === c.granted && observed.mode === c.grantedMode)
    return phase === 'cleanup' ? 'revoke' : 'valid';
  assert.equal(phase, 'cleanup');
  assert.equal(observed.acl, c.baseline);
  assert.equal(observed.mode, c.baselineMode);
  return 'unchanged';
}
export function validateRehearsalState(state, approval) {
  exact(state, ['schemaVersion', 'kind', 'approvalId', 'context']);
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.kind, 'credential-free-rehearsal');
  assert.equal(state.approvalId, approval.approvalId);
  validateConnectorContext(state.context);
  validateConnectorApproval(approval, state.context, Date.parse(approval.issuedAt));
}
export function verifyFirewallState(state, active, policy) {
  exact(state, ['schemaVersion', 'approvalId', 'policySha256']);
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.approvalId, active.approvalId);
  assert.equal(state.policySha256, digest(policy));
}
export function workerArguments() {
  const deps = [rehearsalUnit, edge, 'docker.service'].join(' ');
  const args = sandboxArgs(['/usr/bin/sleep', '75']);
  const options = args.slice(2, -2).filter((arg) => !arg.startsWith('--property=RuntimeMaxSec='));
  return [
    '--unit=' + workerUnit,
    ...options,
    '--property=RuntimeMaxSec=75s',
    '--property=Restart=no',
    '--property=KillMode=control-group',
    '--property=TimeoutStartSec=15s',
    '--property=Requisite=' + deps,
    '--property=After=' + deps,
    '--property=PartOf=' + deps,
    '--property=BindsTo=' + rehearsalUnit,
    '/usr/bin/sleep',
    '75',
  ];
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
function exists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}
function readState(name) {
  return readLocalAcceptance(privatePath(name), verifyOwnedPath);
}
function noCloudflared() {
  for (const name of [
    'cloudflared.service',
    'ovranto-vm-lab-connector.service',
    'ovranto-vm-lab-connector-guardian.service',
  ])
    assert.equal(unit(name, 'ActiveState'), 'inactive');
  verifyOwnedPath('/usr/bin/pgrep', 'executable');
  const result = spawnSync('/usr/bin/pgrep', ['-x', 'cloudflared'], {
    env,
    timeout: 5000,
    stdio: 'ignore',
  });
  assert.ok(!result.error && result.status === 1);
}
function bootGuard(context) {
  verifyTrustedHomePaths();
  assert.equal(readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(), context.bootId);
  assert.equal(
    readFileSync('/sys/class/dmi/id/product_uuid', 'utf8').trim().toLowerCase(),
    context.uuid,
  );
  noCloudflared();
}
function edgeGuard(context) {
  bootGuard(context);
  assert.equal(unit(edge, 'ActiveState'), 'active');
  assert.equal(unit(edge, 'InvocationID'), context.edgeInvocation);
  assert.equal(unit('docker.service', 'ActiveState'), 'active');
}
function verifyInstalledRehearsal(main) {
  verifyTrustedHomePaths();
  const path = '/etc/systemd/system/' + rehearsalUnit;
  const canonical = join(hostPaths.code, 'infra/services', rehearsalUnit);
  verifyOwnedPath(path, 'file');
  verifyOwnedPath(canonical, 'file');
  assert.deepEqual(readFileSync(path), readFileSync(canonical));
  assert.equal(unit(rehearsalUnit, 'FragmentPath'), path);
  assert.equal(unit(rehearsalUnit, 'DropInPaths'), '');
  assert.equal(unit(rehearsalUnit, 'User'), 'root');
  assert.equal(unit(rehearsalUnit, 'Group'), 'root');
  assert.equal(unit(rehearsalUnit, 'KillMode'), 'mixed');
  if (main) {
    assert.equal(unit(rehearsalUnit, 'ActiveState'), 'active');
    assert.equal(unit(rehearsalUnit, 'MainPID'), String(process.pid));
  }
}
function observeAcl(kind, context) {
  const path = kind === 'directory' ? runtime : socket;
  if (!exists(path)) return null;
  const st = lstatSync(path, { bigint: true });
  const expected = kind === 'directory' ? context.directory : context.socket;
  assert.equal(realpathSync(path), path);
  assert.ok(kind === 'directory' ? st.isDirectory() : st.isSocket());
  assert.equal(st.uid, BigInt(context.caddyUid));
  assert.deepEqual({ dev: st.dev.toString(), ino: st.ino.toString() }, expected);
  return { mode: Number(st.mode & 0o7777n), acl: run('/usr/bin/getfacl', ['-cpn', '--', path]) };
}
function changeAcl(kind, context, phase) {
  const path = kind === 'directory' ? runtime : socket;
  const c = aclContract(kind, context.connectorUid);
  const decision = aclTransition(kind, context.connectorUid, observeAcl(kind, context), phase);
  if (decision === 'grant') {
    run('/usr/bin/setfacl', ['-m', 'u:' + context.connectorUid + ':' + c.entry, '--', path]);
    assert.deepEqual(observeAcl(kind, context), { mode: c.grantedMode, acl: c.granted });
  }
  if (decision === 'revoke') {
    run('/usr/bin/setfacl', ['-b', '--', path]);
    assert.deepEqual(observeAcl(kind, context), { mode: c.baselineMode, acl: c.baseline });
  }
}
function isolation(context, closed = false) {
  return createTrustedIsolationCommands({
    guard: () => (closed ? bootGuard(context) : edgeGuard(context)),
    verifyPath: verifyOwnedPath,
    paths: hostPaths,
  });
}
function tablePresent(commands) {
  return commands.listTables().some((t) => t.family === 'inet' && t.name === connectorTable);
}
function policy() {
  return connectorTableSnapshot(
    run('/usr/sbin/nft', ['-j', 'list', 'table', 'inet', connectorTable]),
  ).policy;
}
function readActive() {
  const state = readState(activeName);
  assert.match(state.approvalId, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  const approval = readState('vm-lab-connector-consumed-' + state.approvalId + '.json');
  validateRehearsalState(state, approval);
  return state;
}
function assertWorkerStopped() {
  assert.equal(unit(workerUnit, 'ActiveState'), 'inactive');
  assert.ok(['0', ''].includes(unit(workerUnit, 'MainPID')));
}
// After= orders the worker stop BEFORE the supervisor receives SIGTERM.
// Recognize only this unit's real stop job, not an unrelated worker exit.
export function hasRehearsalStopJob(output) {
  return output.split('\n').some((line) => {
    const [id, name, type, state, ...extra] = line.trim().split(/\s+/);
    return (
      /^[1-9][0-9]*$/.test(id) &&
      name === rehearsalUnit &&
      type === 'stop' &&
      ['waiting', 'running'].includes(state) &&
      !extra.length
    );
  });
}
class RehearsalStopped extends Error {}
function stopRequested() {
  return (
    stopping ||
    hasRehearsalStopJob(
      run('/usr/bin/systemctl', ['list-jobs', '--no-legend', '--no-pager', '--plain']),
    )
  );
}
function checkStop() {
  if (stopRequested()) throw new RehearsalStopped();
}
// Yield before querying systemd so a pending SIGTERM handler can run even
// when the preceding root command was synchronous. Never interrupt cleanup.
async function checkpoint() {
  await yieldTurn();
  checkStop();
}
async function monitor(state, workerInvocation) {
  await checkpoint();
  const context = state.context;
  edgeGuard(context);
  assert.deepEqual(readActive(), state);
  try {
    assert.equal(unit(workerUnit, 'ActiveState'), 'active');
    assert.match(workerInvocation, /^[a-f0-9]{32}$/);
    assert.notEqual(workerInvocation, '0'.repeat(32));
    assert.equal(unit(workerUnit, 'InvocationID'), workerInvocation);
    const pid = unit(workerUnit, 'MainPID');
    assert.match(pid, /^[1-9][0-9]*$/);
    assert.equal(realpathSync('/proc/' + pid + '/exe'), '/usr/bin/sleep');
    assert.equal(unit(workerUnit, 'User'), 'ovranto-tunnel');
    assert.equal(unit(workerUnit, 'ControlGroup'), '/system.slice/' + workerUnit);
    verifyBpfAttachment(
      run('/usr/sbin/bpftool', [
        '-j',
        'cgroup',
        'show',
        '/sys/fs/cgroup/system.slice/' + workerUnit,
      ]),
    );
  } catch (error) {
    // Only disappearance during an actual stop transaction is cancellation.
    // Any live worker identity/BPF mismatch or unrequested exit still fails.
    await yieldTurn();
    if (stopRequested() && ['inactive', 'deactivating'].includes(unit(workerUnit, 'ActiveState')))
      throw new RehearsalStopped();
    throw error;
  }
  const commands = isolation(context);
  assert.equal(firewallDigest(commands.readRules()), context.firewallSha256);
  assert.ok(tablePresent(commands));
  verifyFirewallState(readState(firewallName), state, policy());
  for (const kind of ['directory', 'socket'])
    assert.equal(
      aclTransition(kind, context.connectorUid, observeAcl(kind, context), 'monitor'),
      'valid',
    );
}
async function prepare() {
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    verifyInstalledRehearsal(true);
    assertWorkerStopped();
    phase = 'review';
    const context = await reviewCurrentConnectorContext(true);
    await checkpoint();
    edgeGuard(context);
    phase = 'prepare-resources';
    const approval = consumeConnectorApproval(hostPaths.private, context);
    const state = {
      schemaVersion: 1,
      kind: 'credential-free-rehearsal',
      approvalId: approval.approvalId,
      context,
    };
    validateRehearsalState(state, approval);
    writeLocalAcceptance(privatePath(activeName), state);
    const commands = isolation(context);
    const rules = connectorPortRules(context.connectorUid, edgeIps, egressIps);
    assert.equal(tablePresent(commands), false);
    commands.checkRules(rules);
    assert.equal(tablePresent(commands), false);
    commands.applyRules(rules);
    writeLocalAcceptance(privatePath(firewallName), {
      schemaVersion: 1,
      approvalId: state.approvalId,
      policySha256: digest(policy()),
    });
    // Validate the exact live-policy parser while no tunnel credential is loaded.
    // The rollback snapshot already exists if the kernel JSON format differs.
    verifyConnectorPortPolicy(
      run('/usr/sbin/nft', ['-j', '-nn', 'list', 'table', 'inet', connectorTable]),
      context.connectorUid,
      edgeIps,
      egressIps,
    );
    console.log('CONNECTOR_LIVE_PORT_POLICY_REHEARSAL_PASS');
    await checkpoint();
    changeAcl('directory', context, 'grant');
    changeAcl('socket', context, 'grant');
    verifyOwnedPath('/usr/bin/sleep', 'executable');
    await checkpoint();
    phase = 'worker-start';
    run('/usr/bin/systemd-run', workerArguments());
    await checkpoint();
    const workerInvocation = unit(workerUnit, 'InvocationID');
    await monitor(state, workerInvocation);
    console.log('CONNECTOR_REHEARSAL_RESOURCES_READY');
    return { state, workerInvocation };
  });
}
async function cleanup() {
  verifyInstalledRehearsal(false);
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    if (!exists(privatePath(activeName))) {
      assert.equal(exists(privatePath(firewallName)), false);
      assertWorkerStopped();
      noCloudflared();
      const tables = JSON.parse(run('/usr/sbin/nft', ['-j', 'list', 'tables'])).nftables;
      assert.ok(
        !tables.some((row) => row.table?.family === 'inet' && row.table?.name === connectorTable),
      );
      return;
    }
    const state = readActive();
    const context = state.context;
    bootGuard(context);
    if (unit(workerUnit, 'ActiveState') !== 'inactive')
      run('/usr/bin/systemctl', ['stop', workerUnit], 20000);
    assertWorkerStopped();
    // Revoke only the exact grant on the original object. A disappeared
    // edge is already closed. Any unrecognized inode/ACL is left untouched.
    for (const kind of ['socket', 'directory']) changeAcl(kind, context, 'cleanup');
    const commands = isolation(context, true);
    if (tablePresent(commands)) {
      // Crash between table creation and snapshot: keep the restrictive
      // table and state; require manual inspection rather than guessing.
      verifyFirewallState(readState(firewallName), state, policy());
      commands.applyRules('delete table inet ' + connectorTable + '\n');
      assert.equal(tablePresent(commands), false);
    }
    assert.equal(firewallDigest(commands.readRules()), context.firewallSha256);
    if (exists(privatePath(firewallName))) unlinkSync(privatePath(firewallName));
    unlinkSync(privatePath(activeName));
    const fd = openSync(hostPaths.private, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    console.log('CONNECTOR_REHEARSAL_CLEANUP_PASS');
  });
}
let stopping = false;
let phase = 'startup';
// Log only fixed stage/category values, never raw exception messages, command
// arguments, stderr, credential contents, paths or assertion actual/expected.
export function rehearsalFailureCategory(error) {
  if (error?.signal === 'SIGTERM') return 'child-sigterm';
  if (error?.signal === 'SIGKILL') return 'child-sigkill';
  if (error?.code === 'ERR_ASSERTION') return 'assertion';
  if (error?.code === 'ENOENT') return 'missing';
  if (error?.code === 'ETIMEDOUT') return 'timeout';
  if (Number.isInteger(error?.status)) return 'child-exit';
  return 'other';
}
async function rehearse() {
  process.on('SIGTERM', () => {
    stopping = true;
  });
  process.on('SIGINT', () => {
    stopping = true;
  });
  let cancelled = false;
  try {
    const { state, workerInvocation } = await prepare();
    phase = 'origin-probes';
    // Exercise the exact five private TLS origins and blocked paths under
    // the dedicated UID while the rehearsal resources are present.
    for (const [host, path] of Object.entries(probePaths)) {
      await checkpoint();
      await monitor(state, workerInvocation);
      assert.equal(run('/usr/bin/systemd-run', offlineProbeArgs(host, path), 30000), '200');
      await checkpoint();
      assert.equal(
        run('/usr/bin/systemd-run', offlineProbeArgs(host, '/internal/metrics'), 30000),
        '404',
      );
    }
    await checkpoint();
    phase = 'cloud-recheck';
    await verifyCurrentConnectorCloud(state.context);
    await monitor(state, workerInvocation);
    console.log('CONNECTOR_REHEARSAL_CLOUD_AND_ORIGIN_PASS');
    phase = 'hold';
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      await checkpoint();
      await delay(1000);
      await monitor(state, workerInvocation);
    }
    await checkpoint();
    console.log('CONNECTOR_REHEARSAL_PASS; no tunnel connection');
  } catch (error) {
    if (!(error instanceof RehearsalStopped)) {
      console.error('CONNECTOR_REHEARSAL_STAGE_FAILURE', phase, rehearsalFailureCategory(error));
      throw error;
    }
    // Do not report a clean cancellation until exact cleanup has succeeded.
    cancelled = true;
  } finally {
    phase = 'cleanup';
    await cleanup();
  }
  if (cancelled) console.log('CONNECTOR_REHEARSAL_STOPPED_CLEANLY; no tunnel connection');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(process.argv.length, 3);
    if (process.argv[2] === 'rehearse-local') await rehearse();
    else {
      assert.equal(process.argv[2], 'cleanup-rehearsal');
      phase = 'stop-post-cleanup';
      await cleanup();
    }
  } catch (error) {
    console.error('CONNECTOR_REHEARSAL_FAILURE', phase, rehearsalFailureCategory(error));
    // Fail closed if exact restoration cannot be proven. Nonblocking avoids
    // a stop-job ordering deadlock with PartOf/After on the private edge.
    try {
      run('/usr/bin/systemctl', ['--no-block', 'stop', edge]);
    } catch {
      /* manual containment needed */
    }
    console.error(
      'Connector rehearsal rejected or cleanup incomplete; stop edge, inspect retained state. No tunnel authorized.',
    );
    process.exitCode = 1;
  }
}
