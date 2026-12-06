// Separate owner consent for a future real-tunnel pilot. No CLI, no network,
// no service start. The existing candidate remains blocked. A later guardian
// must collect these exact code/unit/policy digests from trusted local paths.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { constants, openSync, closeSync, fsyncSync, linkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { readPrivateInput } from './staging-home-access-audit.mjs';
import { validateConnectorContext } from './staging-vm-connector-approval.mjs';
export const liveConnectorApprovalName = 'vm-lab-live-connector-approved.json';
export const liveConnectorConfirmation = 'START_OWNER_ONLY_SYNTHETIC_VM_LIVE_TUNNEL';
export const liveConnectorApprovalMaxMs = 300_000;
export const liveConnectorRuntimeSeconds = 900;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const launchDigests = Object.freeze([
  'guardianUnitSha256',
  'guardianCodeSha256',
  'workerUnitSha256',
  'workerGateSha256',
  'workerConfigSha256',
  'portPolicySha256',
]);
export function validateLiveConnectorContext(context) {
  exact(context, ['connectorContext', ...launchDigests]);
  validateConnectorContext(context.connectorContext);
  for (const key of launchDigests) assert.match(context[key], /^[a-f0-9]{64}$/);
  // The real worker must be separately reviewed, not the blocked candidate.
  assert.notEqual(context.workerUnitSha256, context.connectorContext.connectorUnitSha256);
}
export function createLiveConnectorApproval(context, now = Date.now(), approvalId = randomUUID()) {
  validateLiveConnectorContext(context);
  assert.ok(Number.isSafeInteger(now));
  assert.match(approvalId, uuid);
  return {
    schemaVersion: 1,
    project: 'ovranto-staging-home',
    scope: 'owner-only-synthetic-live-tunnel',
    confirmation: liveConnectorConfirmation,
    approvalId,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + liveConnectorApprovalMaxMs).toISOString(),
    runtimeMaxSeconds: liveConnectorRuntimeSeconds,
    ownerOnly: true,
    syntheticOnly: true,
    productionAuthorized: false,
    context: structuredClone(context),
  };
}
export function validateLiveConnectorApproval(approval, context, now = Date.now()) {
  validateLiveConnectorContext(context);
  exact(approval, [
    'schemaVersion',
    'project',
    'scope',
    'confirmation',
    'approvalId',
    'issuedAt',
    'expiresAt',
    'runtimeMaxSeconds',
    'ownerOnly',
    'syntheticOnly',
    'productionAuthorized',
    'context',
  ]);
  assert.equal(approval.schemaVersion, 1);
  assert.equal(approval.project, 'ovranto-staging-home');
  assert.equal(approval.scope, 'owner-only-synthetic-live-tunnel');
  assert.equal(approval.confirmation, liveConnectorConfirmation);
  assert.equal(approval.ownerOnly, true);
  assert.equal(approval.syntheticOnly, true);
  assert.equal(approval.productionAuthorized, false);
  assert.equal(approval.runtimeMaxSeconds, liveConnectorRuntimeSeconds);
  assert.match(approval.approvalId, uuid);
  assert.ok(Number.isSafeInteger(now));
  const issued = Date.parse(approval.issuedAt),
    expires = Date.parse(approval.expiresAt);
  assert.equal(new Date(issued).toISOString(), approval.issuedAt);
  assert.equal(new Date(expires).toISOString(), approval.expiresAt);
  assert.ok(issued <= now && now < expires && expires - issued <= liveConnectorApprovalMaxMs);
  validateLiveConnectorContext(approval.context);
  assert.deepEqual(approval.context, context);
}
function syncDirectory(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
// Caller must hold the trusted operation lock and re-collect actual live
// context. Exclusive durable consumed record; interrupted link fails closed.
export function consumeLiveConnectorApproval(directory, context, now = Date.now()) {
  const path = join(directory, liveConnectorApprovalName);
  const approval = JSON.parse(readPrivateInput(path, 32768));
  validateLiveConnectorApproval(approval, context, now);
  linkSync(
    path,
    join(directory, 'vm-lab-live-connector-consumed-' + approval.approvalId + '.json'),
  );
  syncDirectory(directory);
  unlinkSync(path);
  syncDirectory(directory);
  return approval;
}
