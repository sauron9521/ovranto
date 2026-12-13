// VPS06b.5: local worker identity and systemd shutdown proof.
// This adapter never starts a service or reads tunnel credentials.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, statSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  hostPaths,
  verifyTrustedHomePaths,
  verifyOwnedPath,
  observeVpsIdentity,
} from './staging-home-executor.mjs';
import { readLocalAcceptance } from './staging-home-acceptance.mjs';
import { readTrustedVpsGuardianOwnership } from './staging-vps-guardian-state.mjs';
import { workerUnit, startedName, readyName } from './staging-vps-worker-gate.mjs';
import { validateVpsWorkerHistory } from './staging-vps-guardian-integration.mjs';
import { verifyBpfAttachment } from './staging-vm-connector-egress.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const pidPattern = /^[1-9][0-9]*$/;
const invocationPattern = /^[a-f0-9]{32}$/;
const executable = '/usr/bin/cloudflared';
const cgroup = '/system.slice/' + workerUnit;
const env = { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' };
const hash = (value) => createHash('sha256').update(value).digest('hex');

// Only journald's trusted process metadata may establish local identity.
// A cloud inventory alone cannot identify the local worker. Accept exactly
// one generated ID from this process/invocation/boot, never free text.
export function connectorIdFromJournal(output, expected) {
  assert.match(expected.pid, pidPattern);
  assert.match(expected.invocation, invocationPattern);
  assert.match(expected.bootId, uuid);
  assert.ok(Number.isSafeInteger(expected.uid) && expected.uid > 0);
  const rows = output
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row._SYSTEMD_UNIT, workerUnit);
  assert.equal(row._SYSTEMD_INVOCATION_ID, expected.invocation);
  assert.equal(row._BOOT_ID, expected.bootId.replaceAll('-', ''));
  assert.equal(row._PID, expected.pid);
  assert.equal(row._UID, String(expected.uid));
  assert.equal(row._EXE, executable);
  assert.equal(typeof row.MESSAGE, 'string');
  const match = row.MESSAGE.match(
    /^(?:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:[.]\d+)?Z INF )?Generated Connector ID: ([a-f0-9-]{36})$/,
  );
  assert.ok(match && uuid.test(match[1]) && match[1] !== '00000000-0000-0000-0000-000000000000');
  return match[1];
}

export function validateRunningWorkerObservation(observed, state, started, consumed) {
  validateVpsWorkerHistory(started, state, consumed);
  assert.equal(observed.activeState, 'active');
  assert.equal(observed.subState, 'running');
  assert.equal(observed.invocation, started.workerInvocation);
  assert.match(observed.mainPid, pidPattern);
  assert.equal(observed.controlPid, '0');
  assert.deepEqual(observed.processIds, [observed.mainPid]);
  assert.equal(observed.executable, executable);
  assert.deepEqual(observed.processBinaryIdentity, observed.installedBinaryIdentity);
  assert.equal(observed.binarySha256, state.context.connectorBinarySha256);
  assert.equal(observed.uid, state.context.connectorUid);
  assert.equal(observed.cgroup, cgroup);
  assert.equal(observed.processCgroup, '0::' + cgroup);
  assert.match(observed.startTicks, pidPattern);
  assert.equal(observed.readyPresent, false);
  verifyBpfAttachment(observed.bpf);
  return connectorIdFromJournal(observed.journal, {
    pid: observed.mainPid,
    invocation: observed.invocation,
    bootId: state.context.bootId,
    uid: observed.uid,
  });
}

export function assertStoppedWorkerObservation(observed) {
  assert.ok(['inactive', 'failed'].includes(observed.activeState));
  assert.equal(observed.mainPid, '0');
  assert.equal(observed.controlPid, '0');
  assert.deepEqual(observed.processIds, []);
  assert.ok(observed.cgroup === '' || observed.cgroup === cgroup);
  assert.deepEqual(observed.cgroupPids, []);
  assert.deepEqual(observed.workerJobs, []);
}

function run(binary, args, limit = 1024 * 1024, timeout = 10000) {
  verifyOwnedPath(binary, 'executable');
  return execFileSync(binary, args, {
    env,
    encoding: 'utf8',
    timeout,
    maxBuffer: limit,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
function workerProperties() {
  const keys = ['ActiveState', 'SubState', 'InvocationID', 'MainPID', 'ControlPID', 'ControlGroup'];
  const text = run('/usr/bin/systemctl', [
    'show',
    workerUnit,
    ...keys.map((k) => '--property=' + k),
  ]);
  const entries = text.split('\n').map((line) => {
    const index = line.indexOf('=');
    assert.ok(index > 0);
    return [line.slice(0, index), line.slice(index + 1)];
  });
  assert.equal(entries.length, keys.length);
  assert.deepEqual(entries.map((e) => e[0]).sort(), [...keys].sort());
  return Object.fromEntries(entries);
}
function processIds() {
  verifyOwnedPath('/usr/bin/pgrep', 'executable');
  const result = spawnSync('/usr/bin/pgrep', ['-x', 'cloudflared'], {
    env,
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 65536,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.ok(!result.error && [0, 1].includes(result.status));
  const ids = result.stdout.trim().split('\n').filter(Boolean);
  assert.ok(ids.every((id) => pidPattern.test(id)));
  assert.equal(result.status === 1, ids.length === 0);
  return ids;
}
function exists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
function assertOwnedSession(state) {
  verifyTrustedHomePaths();
  verifyOwnedPath('/etc/machine-id', 'file');
  assert.deepEqual(observeVpsIdentity(), {
    machineIdSha256: state.context.machineIdSha256,
    bootId: state.context.bootId,
  });
  assert.deepEqual(readTrustedVpsGuardianOwnership(), state);
}
function assertInstalledWorker(state) {
  const file = '/etc/systemd/system/' + workerUnit;
  const candidate = join(hostPaths.code, 'infra/services', workerUnit);
  for (const path of [file, candidate]) verifyOwnedPath(path, 'file');
  assert.equal(hash(readFileSync(file)), state.context.connectorUnitSha256);
  assert.equal(hash(readFileSync(candidate)), state.context.connectorUnitSha256);
  const show = (property) =>
    run('/usr/bin/systemctl', ['show', workerUnit, '--property=' + property, '--value']);
  assert.equal(show('FragmentPath'), file);
  assert.equal(show('DropInPaths'), '');
  assert.equal(show('NeedDaemonReload'), 'no');
}
function read(name) {
  return readLocalAcceptance(join(hostPaths.private, name), verifyOwnedPath);
}
function procSnapshot(pid) {
  assert.match(pid, pidPattern);
  const path = '/proc/' + pid;
  const stat = readFileSync(path + '/stat', 'utf8');
  const last = stat.lastIndexOf(')');
  assert.ok(last > 0);
  const startTicks = stat.slice(last + 2).split(' ')[19];
  assert.match(startTicks, pidPattern);
  const uid = readFileSync(path + '/status', 'utf8').match(
    /^Uid:\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/m,
  );
  assert.ok(uid && uid.slice(1).every((v) => v === uid[1]));
  const bin = statSync(path + '/exe', { bigint: true });
  return {
    processBinaryIdentity: { dev: bin.dev.toString(), ino: bin.ino.toString() },
    executable: realpathSync(path + '/exe'),
    uid: Number(uid[1]),
    startTicks,
    processCgroup: readFileSync(path + '/cgroup', 'utf8').trim(),
  };
}

export function observeTrustedVpsWorker(state) {
  assertOwnedSession(state);
  assertInstalledWorker(state);
  assert.ok(Date.now() < Date.parse(state.deadlineAt));
  const first = workerProperties();
  assert.equal(first.ActiveState, 'active');
  assert.match(first.MainPID, pidPattern);
  assert.match(first.InvocationID, invocationPattern);
  const process = procSnapshot(first.MainPID);
  verifyOwnedPath(executable, 'executable');
  const binary = lstatSync(executable, { bigint: true });
  assert.ok(binary.size > 0n && binary.size <= 128n * 1024n * 1024n);
  const started = read(startedName);
  const consumed = read('vps-connector-consumed-' + state.approvalId + '.json');
  const observed = {
    activeState: first.ActiveState,
    subState: first.SubState,
    invocation: first.InvocationID,
    mainPid: first.MainPID,
    controlPid: first.ControlPID,
    cgroup: first.ControlGroup,
    ...process,
    processIds: processIds(),
    binarySha256: hash(readFileSync(executable)),
    installedBinaryIdentity: { dev: binary.dev.toString(), ino: binary.ino.toString() },
    readyPresent: exists(join(hostPaths.private, readyName)),
    bpf: run('/usr/sbin/bpftool', ['-j', 'cgroup', 'show', '/sys/fs/cgroup' + cgroup]),
    journal: run(
      '/usr/bin/journalctl',
      [
        '--boot',
        '--no-pager',
        '--output=json',
        '--output-fields=MESSAGE,_PID,_UID,_EXE,_BOOT_ID,_SYSTEMD_UNIT,_SYSTEMD_INVOCATION_ID',
        '--grep=Generated Connector ID:',
        '--lines=2',
        '_SYSTEMD_UNIT=' + workerUnit,
        '_SYSTEMD_INVOCATION_ID=' + first.InvocationID,
        '_PID=' + first.MainPID,
      ],
      65536,
    ),
  };
  const id = validateRunningWorkerObservation(observed, state, started, consumed);
  assert.deepEqual(workerProperties(), first);
  assert.deepEqual(procSnapshot(first.MainPID), process);
  assert.deepEqual(read(startedName), started);
  assertOwnedSession(state);
  return id;
}

function stoppedSnapshot() {
  const properties = workerProperties();
  const jobs = run('/usr/bin/systemctl', ['list-jobs', '--no-legend', '--no-pager', '--plain'])
    .split('\n')
    .filter(Boolean);
  const workerJobs = jobs.filter((line) => line.trim().split(/\s+/)[1] === workerUnit);
  const path = '/sys/fs/cgroup' + cgroup;
  let pids = [];
  if (exists(path)) {
    assert.equal(realpathSync(path), path);
    // populated=0 checks descendants as well as the service root.
    const events = readFileSync(path + '/cgroup.events', 'utf8');
    assert.match(events, /^populated 0$/m);
    pids = readFileSync(path + '/cgroup.procs', 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean);
  }
  return {
    activeState: properties.ActiveState,
    mainPid: properties.MainPID,
    controlPid: properties.ControlPID,
    cgroup: properties.ControlGroup,
    processIds: processIds(),
    cgroupPids: pids,
    workerJobs,
  };
}

export function assertTrustedVpsWorkerClosed() {
  verifyTrustedHomePaths();
  assertStoppedWorkerObservation(stoppedSnapshot());
  assertStoppedWorkerObservation(stoppedSnapshot());
}

export function assertTrustedVpsWorkerStopped(state) {
  assertOwnedSession(state);
  assertInstalledWorker(state);
  assertTrustedVpsWorkerClosed();
  assertOwnedSession(state);
}

// Stop only an invocation recorded by the owned session. A start job or
// unexpected process with no started receipt is a manual-recovery case.
// Never kill arbitrary processes or remove an egress rule here.
export function stopTrustedVpsWorker(state) {
  assertOwnedSession(state);
  assertInstalledWorker(state);
  const p = workerProperties();
  if (['inactive', 'failed'].includes(p.ActiveState)) {
    assertTrustedVpsWorkerStopped(state);
    return;
  }
  const started = read(startedName);
  const consumed = read('vps-connector-consumed-' + state.approvalId + '.json');
  validateVpsWorkerHistory(started, state, consumed);
  assert.equal(p.InvocationID, started.workerInvocation);
  assertOwnedSession(state);
  assert.deepEqual(workerProperties(), p);
  run('/usr/bin/systemctl', ['stop', workerUnit], 1024 * 1024, 25000);
  assertTrustedVpsWorkerStopped(state);
}
