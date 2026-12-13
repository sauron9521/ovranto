// Compose the reviewed durable, resource and worker handoff adapters.
// No live systemd start, credential access or connector enablement here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, openSync, closeSync, fsyncSync, lstatSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import {
  hostPaths,
  verifyOwnedPath,
  verifyTrustedHomePaths,
  withExclusiveHomeLock,
} from './staging-home-executor.mjs';
import { readLocalAcceptance, writeLocalAcceptance } from './staging-home-acceptance.mjs';
import {
  activeName,
  consumeTrustedVpsGuardianState,
  readTrustedVpsGuardianOwnership,
} from './staging-vps-guardian-state.mjs';
import { withTrustedVpsResources } from './staging-vps-guardian-resources.mjs';
import {
  createVpsWorkerReady,
  validateVpsWorkerReady,
  readyName,
  startedName,
  verifyActiveVpsRuntime,
} from './staging-vps-worker-gate.mjs';
import { runVpsGuardianSession } from './staging-vps-guardian-session.mjs';

const sha = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const resourceNames = ['directory', 'socket', 'firewall-intent', 'firewall'].map(
  (kind) => 'vps-connector-resource-' + kind + '.json',
);
const consumedName = (state) => {
  assert.match(state.approvalId, uuid);
  return 'vps-connector-consumed-' + state.approvalId + '.json';
};
const completedName = (state) => {
  assert.match(state.approvalId, uuid);
  return 'vps-connector-completed-' + state.approvalId + '.json';
};

// Historical started evidence may outlive the launch lease, but it
// cannot authorize another worker or another Guardian session.
export function validateVpsWorkerHistory(record, state, consumed) {
  const authorized = Date.parse(record.authorizedAt);
  assert.equal(new Date(authorized).toISOString(), record.authorizedAt);
  assert.ok(Date.parse(state.startedAt) <= authorized && authorized < Date.parse(state.deadlineAt));
  assert.ok(
    Date.parse(consumed.issuedAt) <= authorized && authorized < Date.parse(consumed.launchUntil),
  );
  assert.match(record.readySha256, /^[a-f0-9]{64}$/);
  assert.match(record.workerInvocation, /^[a-f0-9]{32}$/);
  assert.notEqual(record.workerInvocation, '0'.repeat(32));
  assert.deepEqual(record, {
    schemaVersion: 1,
    profile: 'vps',
    approvalId: state.approvalId,
    stateSha256: sha(state),
    readySha256: record.readySha256,
    guardianInvocation: state.guardianInvocation,
    workerInvocation: record.workerInvocation,
    authorizedAt: record.authorizedAt,
  });
}

export function finalizeVpsGuardianRecords(state, storage, assertStopped, clock = Date.now) {
  assertStopped();
  assert.deepEqual(storage.read(activeName), state);
  for (const name of resourceNames) assert.equal(storage.exists(name), false);
  const consumed = storage.read(consumedName(state));
  assert.equal(sha(consumed), state.approvalSha256);
  const ready = storage.exists(readyName) ? storage.read(readyName) : null;
  const started = storage.exists(startedName) ? storage.read(startedName) : null;
  if (ready) validateVpsWorkerReady(ready, state, consumed, Date.parse(ready.issuedAt));
  if (started) validateVpsWorkerHistory(started, state, consumed);
  if (ready && started) assert.equal(started.readySha256, sha(ready));
  const name = completedName(state);
  if (!storage.exists(name)) {
    storage.publish(name, {
      schemaVersion: 1,
      profile: 'vps',
      approvalId: state.approvalId,
      stateSha256: sha(state),
      guardianInvocation: state.guardianInvocation,
      ready,
      started,
      completedAt: new Date(clock()).toISOString(),
      workerStopped: true,
    });
  }
  const completed = storage.read(name);
  assert.deepEqual(completed, {
    schemaVersion: 1,
    profile: 'vps',
    approvalId: state.approvalId,
    stateSha256: sha(state),
    guardianInvocation: state.guardianInvocation,
    ready: completed.ready,
    started: completed.started,
    completedAt: completed.completedAt,
    workerStopped: true,
  });
  assert.equal(new Date(Date.parse(completed.completedAt)).toISOString(), completed.completedAt);
  assert.ok(Date.parse(completed.completedAt) >= Date.parse(state.startedAt));
  if (completed.ready)
    validateVpsWorkerReady(completed.ready, state, consumed, Date.parse(completed.ready.issuedAt));
  if (completed.started) validateVpsWorkerHistory(completed.started, state, consumed);
  if (completed.ready && completed.started)
    assert.equal(completed.started.readySha256, sha(completed.ready));
  if (ready) assert.deepEqual(completed.ready, ready);
  if (started) assert.deepEqual(completed.started, started);
  assertStopped();
  if (ready) storage.remove(readyName);
  if (started) storage.remove(startedName);
  assertStopped();
  storage.remove(activeName);
  return completed;
}

function trustedStorage(state) {
  const allowed = [
    activeName,
    readyName,
    startedName,
    consumedName(state),
    completedName(state),
    ...resourceNames,
  ];
  const path = (name) => {
    assert.ok(allowed.includes(name));
    return join(hostPaths.private, name);
  };
  return {
    read: (name) => readLocalAcceptance(path(name), verifyOwnedPath),
    exists: (name) => {
      try {
        lstatSync(path(name));
        return true;
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    },
    publish: (name, value) => writeLocalAcceptance(path(name), value),
    remove: (name) => {
      verifyOwnedPath(path(name), 'file');
      unlinkSync(path(name));
      const fd = openSync(hostPaths.private, constants.O_RDONLY | constants.O_DIRECTORY);
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    },
  };
}

// The local gate and resource adapters stay under their existing lock.
// External systemd start must take place AFTER the ready publication lock
// is released: its ExecStartPre independently needs the same lock.
export function composeVpsGuardianAdapters(control, local) {
  for (const name of [
    'collectAdmission',
    'get',
    'observeReplicas',
    'assertLocal',
    'observeWorker',
    'startWorker',
    'stopWorker',
    'assertWorkerStopped',
    'wait',
    'stopRequested',
  ])
    assert.equal(typeof control[name], 'function');
  for (const name of ['consume', 'resources', 'publishReady', 'finalize'])
    assert.equal(typeof local[name], 'function');
  const resource = (state, fn) => local.resources(state, fn);
  return {
    ...control,
    consumeAndRecord: (approval, context, deadline) => local.consume(approval, context, deadline),
    checkPortPolicy: (state) => resource(state, (ops) => ops.checkPortPolicy()),
    applyPortPolicy: (state) => resource(state, (ops) => ops.applyPortPolicy()),
    verifyPortPolicy: (state) => resource(state, (ops) => ops.verifyPortPolicy()),
    grantDirectory: (state) => resource(state, (ops) => ops.grant('directory')),
    grantSocket: (state) => resource(state, (ops) => ops.grant('socket')),
    verifyResources: (state) => resource(state, (ops) => ops.verifyResources()),
    startWorker: async (state) => {
      await local.publishReady(state);
      await control.startWorker(state);
    },
    revokeSocket: (state) => resource(state, (ops) => ops.revoke('socket')),
    revokeDirectory: (state) => resource(state, (ops) => ops.revoke('directory')),
    removePortPolicy: (state) => resource(state, (ops) => ops.removePortPolicy()),
    finalize: (state) => local.finalize(state),
  };
}

// No default controller: it must independently collect actual local and
// remote observations, verify worker shutdown synchronously under lock,
// and enforce systemd deadlines. Candidate worker stays hard-blocked.
export async function runTrustedVpsGuardian(control, invocation) {
  verifyTrustedHomePaths();
  assert.equal(typeof control.assertStoppedSync, 'function');
  const guards = { active: verifyActiveVpsRuntime, stopped: control.assertStoppedSync };
  const local = {
    consume: (approval, context, deadline) =>
      consumeTrustedVpsGuardianState(
        async () => {
          const input = await control.collectAdmission('launch');
          assert.deepEqual(input.approval, approval);
          assert.deepEqual(input.context, context);
          return input;
        },
        invocation,
        deadline,
      ),
    resources: (state, fn) => withTrustedVpsResources(state, guards, fn),
    publishReady: (state) =>
      withTrustedVpsResources(state, guards, (ops) => {
        ops.verifyResources();
        control.assertStoppedSync(state);
        const storage = trustedStorage(state);
        for (const name of [readyName, startedName, completedName(state)])
          assert.equal(storage.exists(name), false);
        const consumed = storage.read(consumedName(state));
        const ready = createVpsWorkerReady(state, consumed);
        storage.publish(readyName, ready);
        assert.deepEqual(storage.read(readyName), ready);
      }),
    finalize: (state) =>
      withExclusiveHomeLock(hostPaths.lock, async () => {
        assert.deepEqual(readTrustedVpsGuardianOwnership(), state);
        return finalizeVpsGuardianRecords(state, trustedStorage(state), () =>
          control.assertStoppedSync(state),
        );
      }),
  };
  return runVpsGuardianSession(composeVpsGuardianAdapters(control, local));
}
