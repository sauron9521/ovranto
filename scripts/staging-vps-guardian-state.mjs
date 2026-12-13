// VPS06b.4a: durable one-shot approval and cleanup ownership.
// No resource mutation, worker startup, credentials or live CLI.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  constants,
  openSync,
  closeSync,
  fsyncSync,
  linkSync,
  unlinkSync,
  lstatSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  hostPaths,
  verifyOwnedPath,
  verifyTrustedHomePaths,
  observeVpsIdentity,
  withExclusiveHomeLock,
} from './staging-home-executor.mjs';
import { readLocalAcceptance, writeLocalAcceptance } from './staging-home-acceptance.mjs';
import { validateVpsConnectorLease, validateVpsEdgeContext } from './staging-vps-edge-policy.mjs';
import { pilotMaxMs } from './staging-vps-guardian-session.mjs';

export const approvalName = 'vps-connector-approved.json';
export const activeName = 'vps-connector-active.json';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const iso = (time) => new Date(time).toISOString();
function consumedName(id) {
  assert.match(id, uuid);
  return 'vps-connector-consumed-' + id + '.json';
}
function validInvocation(value) {
  assert.match(value, /^[a-f0-9]{32}$/);
  assert.notEqual(value, '0'.repeat(32));
}

export function createVpsGuardianState(input, invocation, deadline, now = Date.now()) {
  const { approval, context, vps, identity, bootApproval, review } = input;
  validateVpsEdgeContext(context, vps, identity, bootApproval, review, now);
  validateVpsConnectorLease(approval, context, bootApproval, 'launch', now);
  validInvocation(invocation);
  assert.ok(Number.isSafeInteger(now) && Number.isSafeInteger(deadline));
  assert.ok(
    now < deadline && deadline <= Math.min(now + pilotMaxMs, Date.parse(approval.leaseUntil)),
  );
  return {
    schemaVersion: 1,
    profile: 'vps',
    approvalId: approval.approvalId,
    approvalSha256: digest(approval),
    guardianInvocation: invocation,
    startedAt: iso(now),
    deadlineAt: iso(deadline),
    context: structuredClone(context),
    // Historical snapshot is needed to authenticate cleanup after expiry,
    // not to authorize starts. It contains no tokens or recovery reports.
    bootApproval: structuredClone(bootApproval),
  };
}

// Validate historical ownership without requiring an unexpired lease.
// A different boot or machine is NOT an authorization to clean resources.
export function validateVpsGuardianOwnership(state, consumed, identity) {
  exact(state, [
    'schemaVersion',
    'profile',
    'approvalId',
    'approvalSha256',
    'guardianInvocation',
    'startedAt',
    'deadlineAt',
    'context',
    'bootApproval',
  ]);
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.profile, 'vps');
  assert.match(state.approvalId, uuid);
  assert.equal(state.approvalId, consumed.approvalId);
  assert.equal(state.approvalSha256, digest(consumed));
  validInvocation(state.guardianInvocation);
  assert.equal(state.context.machineIdSha256, identity.machineIdSha256);
  assert.equal(state.context.bootId, identity.bootId);
  assert.equal(state.context.bootApprovalSha256, digest(state.bootApproval));
  assert.equal(state.bootApproval.machineIdSha256, identity.machineIdSha256);
  assert.equal(state.bootApproval.receiptSha256, state.context.receiptSha256);
  const start = Date.parse(state.startedAt);
  const deadline = Date.parse(state.deadlineAt);
  assert.equal(iso(start), state.startedAt);
  assert.equal(iso(deadline), state.deadlineAt);
  validateVpsConnectorLease(consumed, state.context, state.bootApproval, 'launch', start);
  assert.ok(
    start < deadline && deadline <= Math.min(start + pilotMaxMs, Date.parse(consumed.leaseUntil)),
  );
  return state;
}

// Caller holds the operation lock. Durable approval consumption precedes
// active ownership publication; no resource operation may occur until both
// records are present and verified. A crash between them burns the approval,
// requires manual review and does not grant permission to mutate anything.
export function consumeVpsGuardianState(input, invocation, deadline, storage, clock = Date.now) {
  storage.assertAbsent(activeName);
  const approved = storage.read(approvalName);
  assert.deepEqual(approved, input.approval);
  storage.assertAbsent(consumedName(approved.approvalId));
  const state = createVpsGuardianState(input, invocation, deadline, clock());
  storage.consume(approvalName, consumedName(approved.approvalId));
  storage.assertAbsent(approvalName);
  assert.deepEqual(storage.read(consumedName(approved.approvalId)), approved);
  storage.publish(activeName, state);
  const observed = storage.read(activeName);
  assert.deepEqual(observed, state);
  return validateVpsGuardianOwnership(observed, approved, input.identity);
}

export function readVpsGuardianOwnership(storage, identity) {
  const state = storage.read(activeName);
  const consumed = storage.read(consumedName(state.approvalId));
  return validateVpsGuardianOwnership(state, consumed, identity);
}

function trustedStorage() {
  const path = (name) => {
    assert.ok(
      name === approvalName ||
        name === activeName ||
        /^vps-connector-consumed-[a-f0-9-]{36}[.]json$/.test(name),
    );
    return join(hostPaths.private, name);
  };
  const sync = () => {
    const fd = openSync(hostPaths.private, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  };
  return {
    read: (name) => readLocalAcceptance(path(name), verifyOwnedPath),
    assertAbsent: (name) => {
      try {
        lstatSync(path(name));
      } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
      }
      throw new Error('Existing Guardian state requires manual review');
    },
    consume: (source, destination) => {
      linkSync(path(source), path(destination));
      sync();
      unlinkSync(path(source));
      sync();
    },
    publish: (name, state) => writeLocalAcceptance(path(name), state),
  };
}

// The future trusted Guardian must re-collect all actual local observations
// under this lock. Merely passing input JSON is not a trusted observation.
// No default collector and no exposed CLI; never call from an arbitrary file.
export async function consumeTrustedVpsGuardianState(collect, invocation, deadline) {
  verifyTrustedHomePaths();
  return withExclusiveHomeLock(hostPaths.lock, async () => {
    const input = await collect();
    verifyOwnedPath('/etc/machine-id', 'file');
    assert.deepEqual(input.identity, observeVpsIdentity());
    return consumeVpsGuardianState(input, invocation, deadline, trustedStorage());
  });
}

export function readTrustedVpsGuardianOwnership() {
  verifyTrustedHomePaths();
  verifyOwnedPath('/etc/machine-id', 'file');
  return readVpsGuardianOwnership(trustedStorage(), observeVpsIdentity());
}
