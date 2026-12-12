// VPS06a: dependency-injected owner-only connector admission and lease policy.
// No privileged adapter, ACL mutation, token loading or systemd activation.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { auditHomeAccess, validateAccessReview } from './staging-home-access.mjs';
import { homeTunnelCandidate } from './staging-home-tunnel.mjs';
import { validateVpsBootApproval, vpsReceiptDigest } from './staging-vps-lifecycle-policy.mjs';
import { validateVpsRecoveryEvidence } from './staging-vps-recovery-policy.mjs';

const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const hex = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const timestamp = (value) => {
  const parsed = Date.parse(value);
  assert.ok(Number.isFinite(parsed) && new Date(parsed).toISOString() === value);
  return parsed;
};
export const vpsConnectorConfirmation = 'START_OWNER_ONLY_SYNTHETIC_VPS_TUNNEL';
export const vpsConnectorLaunchMaxMs = 300_000;
// Proposed maximum lease; no implicit renewal or automatic restart.
export const vpsConnectorLeaseMaxMs = 86_400_000;
const digests = [
  'caSha256',
  'edgeConfigSha256',
  'edgeUnitSha256',
  'connectorUnitSha256',
  'guardianUnitSha256',
  'guardianCodeSha256',
  'workerGateSha256',
  'connectorBinarySha256',
  'connectorConfigSha256',
  'portPolicySha256',
  'tokenSha256',
];

export function validateVpsEdgeContext(
  context,
  vps,
  identity,
  bootApproval,
  review,
  now = Date.now(),
) {
  const record = validateVpsBootApproval(bootApproval, vps, identity, now);
  validateAccessReview(review);
  homeTunnelCandidate(review);
  const owners = Object.values(review.allowedEmails);
  assert.ok(owners.every((emails) => emails.length === 1 && emails[0] === owners[0][0]));
  exact(context, [
    'receiptSha256',
    'bootApprovalSha256',
    'machineIdSha256',
    'bootId',
    'reviewSha256',
    'firewallSha256',
    'configurationVersion',
    'edgeInvocation',
    'directory',
    'socket',
    'caddyUid',
    'connectorUid',
    ...digests,
  ]);
  assert.equal(context.receiptSha256, vpsReceiptDigest(vps));
  assert.equal(context.bootApprovalSha256, digest(bootApproval));
  assert.equal(context.machineIdSha256, identity.machineIdSha256);
  assert.equal(context.bootId, identity.bootId);
  assert.equal(context.reviewSha256, digest(review));
  assert.equal(context.firewallSha256, record.firewallSha256);
  assert.equal(context.caddyUid, record.caddyUid);
  assert.ok(
    Number.isSafeInteger(context.connectorUid) &&
      context.connectorUid > 0 &&
      context.connectorUid < 4294967295,
  );
  assert.notEqual(context.connectorUid, context.caddyUid);
  assert.ok(Number.isSafeInteger(context.configurationVersion) && context.configurationVersion > 0);
  assert.match(context.edgeInvocation, /^[a-f0-9]{32}$/);
  assert.notEqual(context.edgeInvocation, '0'.repeat(32));
  for (const key of digests) assert.match(context[key], hex);
  for (const entry of [context.directory, context.socket]) {
    exact(entry, ['dev', 'ino']);
    assert.match(entry.dev, /^(0|[1-9][0-9]*)$/);
    assert.match(entry.ino, /^[1-9][0-9]*$/);
  }
  assert.notDeepEqual(context.directory, context.socket);
  return record;
}

export function validateVpsConnectorLease(
  approval,
  context,
  bootApproval,
  phase,
  now = Date.now(),
) {
  exact(approval, [
    'schemaVersion',
    'project',
    'profile',
    'confirmation',
    'approvalId',
    'issuedAt',
    'launchUntil',
    'leaseUntil',
    'ownerOnly',
    'syntheticOnly',
    'productionAuthorized',
    'context',
  ]);
  assert.equal(approval.schemaVersion, 1);
  assert.equal(approval.project, 'ovranto-staging-home');
  assert.equal(approval.profile, 'vps');
  assert.equal(approval.confirmation, vpsConnectorConfirmation);
  assert.match(approval.approvalId, uuid);
  assert.equal(approval.ownerOnly, true);
  assert.equal(approval.syntheticOnly, true);
  assert.equal(approval.productionAuthorized, false);
  assert.deepEqual(approval.context, context);
  const issued = timestamp(approval.issuedAt);
  const launchUntil = timestamp(approval.launchUntil);
  const leaseUntil = timestamp(approval.leaseUntil);
  assert.ok(timestamp(bootApproval.issuedAt) <= issued && issued <= now && now < leaseUntil);
  assert.ok(issued < launchUntil && launchUntil <= leaseUntil);
  assert.ok(launchUntil - issued <= vpsConnectorLaunchMaxMs);
  assert.ok(leaseUntil - issued <= vpsConnectorLeaseMaxMs);
  assert.ok(leaseUntil <= timestamp(bootApproval.expiresAt));
  assert.ok(['launch', 'monitor'].includes(phase));
  if (phase === 'launch') assert.ok(now < launchUntil);
}

// Adapter contract: observeReplicas must obtain complete authenticated
// account-scoped inventory, not a dashboard status or caller-supplied JSON.
// A local trusted adapter must bind the running connector's actual ID.
export function validateVpsReplicaInventory(inventory, review, phase, connectorId) {
  exact(inventory, ['accountId', 'tunnelId', 'complete', 'activeConnectorIds']);
  assert.equal(inventory.accountId, review.accountId);
  assert.equal(inventory.tunnelId, review.tunnelId);
  assert.equal(inventory.complete, true);
  assert.ok(Array.isArray(inventory.activeConnectorIds));
  assert.ok(inventory.activeConnectorIds.every((id) => uuid.test(id)));
  assert.ok(['launch', 'monitor'].includes(phase));
  if (phase === 'launch') {
    assert.equal(connectorId, undefined);
    assert.deepEqual(inventory.activeConnectorIds, []);
  } else {
    assert.match(connectorId, uuid);
    assert.deepEqual(inventory.activeConnectorIds, [connectorId]);
  }
}

// Read-only cloud admission. All local inputs must be freshly collected by
// the future trusted guardian; synthetic adapters do not prove live state.
export async function auditVpsConnectorAdmission(
  { approval, context, vps, identity, bootApproval, review, recovery, phase, connectorId },
  { get, observeReplicas, clock = Date.now },
) {
  const check = () => {
    const now = clock();
    validateVpsEdgeContext(context, vps, identity, bootApproval, review, now);
    validateVpsConnectorLease(approval, context, bootApproval, phase, now);
    validateVpsRecoveryEvidence(
      recovery.evidence,
      vps,
      identity,
      recovery.review,
      recovery.reports,
      now,
    );
  };
  check();
  const before = await observeReplicas(review.accountId, review.tunnelId);
  validateVpsReplicaInventory(before, review, phase, connectorId);
  const result = await auditHomeAccess(review, get);
  assert.equal(result.configurationVersion, context.configurationVersion);
  const after = await observeReplicas(review.accountId, review.tunnelId);
  validateVpsReplicaInventory(after, review, phase, connectorId);
  check();
  return {
    profile: 'vps',
    phase,
    checkedHosts: result.checkedHosts,
    configurationVersion: result.configurationVersion,
    ownerOnly: true,
    deploymentAuthorized: false,
    activationAuthorized: false,
  };
}
