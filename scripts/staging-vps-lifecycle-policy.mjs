// VPS04a: pure lifecycle policy and injected offline preparation.
// No default privileged adapter, systemd enablement or live authorization.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateInstallProfile } from './staging-vm-install-profile.mjs';
import { validateAcceptedHome } from './staging-home-lifecycle.mjs';
import { prepareVmLabFirewall } from './staging-vm-lifecycle-policy.mjs';
import { firewallDigest } from './staging-home-acceptance.mjs';

const project = 'ovranto-staging-home';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex = /^[a-f0-9]{64}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const date = (value) => {
  const parsed = Date.parse(value);
  assert.ok(Number.isFinite(parsed) && new Date(parsed).toISOString() === value);
  return parsed;
};

export function validateVpsReceipt(vps, identity) {
  exact(vps, ['profile', 'binding', 'receipt', 'homeLifecycleAuthorized', 'ingressAuthorized']);
  exact(identity, ['machineIdSha256', 'bootId']);
  assert.equal(vps.profile, 'vps');
  assert.equal(vps.homeLifecycleAuthorized, false);
  assert.equal(vps.ingressAuthorized, false);
  assert.match(identity.bootId, uuid);
  assert.equal(identity.machineIdSha256, vps.binding.machineIdSha256);
  const record = vps.receipt;
  validateInstallProfile(
    {
      confirmation: 'INSTALL_SIGNED_VPS_STAGING_ONLY',
      directory: '/etc/ovranto/staging-home/inputs',
      release: record.request,
      vps: vps.binding,
    },
    'vps',
  );
  exact(record, [
    'schemaVersion',
    'acceptedAt',
    'request',
    'accepted',
    'rollback',
    'firewallSha256',
    'caddyUid',
    'scope',
    'ingressEnabled',
    'bootAuthorized',
  ]);
  assert.equal(record.schemaVersion, 3);
  date(record.acceptedAt);
  assert.equal(record.scope, 'LOCAL_INSTALL_ONLY');
  assert.equal(record.ingressEnabled, false);
  assert.equal(record.bootAuthorized, false);
  validateAcceptedHome(record.accepted);
  assert.equal(record.accepted.sourceSha, record.request.target.sourceSha);
  exact(record.rollback, ['runId', 'runAttempt', 'workflowSha']);
  assert.equal(record.rollback.runId, record.request.rollbackRunId);
  assert.equal(record.rollback.workflowSha, record.request.rollbackWorkflowSha);
  assert.ok(Number.isSafeInteger(record.rollback.runAttempt) && record.rollback.runAttempt > 0);
  assert.match(record.firewallSha256, hex);
  assert.ok(
    Number.isSafeInteger(record.caddyUid) && record.caddyUid > 0 && record.caddyUid < 4294967295,
  );
  return record;
}

export const vpsReceiptDigest = digest;
export const vpsBootApprovalName = 'vps-boot-approved.json';

// Reusable across reboots, but bounded in time and tied to the exact
// accepted runtime. It is not permission to install, migrate or open ingress.
export function validateVpsBootApproval(approval, vps, identity, now = Date.now()) {
  const record = validateVpsReceipt(vps, identity);
  exact(approval, [
    'schemaVersion',
    'project',
    'confirmation',
    'receiptSha256',
    'machineIdSha256',
    'approvalId',
    'issuedAt',
    'expiresAt',
  ]);
  assert.equal(approval.schemaVersion, 1);
  assert.equal(approval.project, project);
  assert.equal(approval.confirmation, 'RESUME_ACCEPTED_VPS_ON_BOOT_ONLY');
  assert.equal(approval.receiptSha256, vpsReceiptDigest(vps));
  assert.equal(approval.machineIdSha256, identity.machineIdSha256);
  assert.match(approval.approvalId, uuid);
  const issued = date(approval.issuedAt);
  const expires = date(approval.expiresAt);
  assert.ok(date(record.acceptedAt) <= issued && issued <= now && now < expires);
  assert.ok(expires - issued <= 30 * 86_400_000);
  return record;
}

function preparation(vps, approval, identity, now) {
  const record = validateVpsBootApproval(approval, vps, identity, now);
  return {
    schemaVersion: 1,
    profile: 'vps',
    receiptSha256: vpsReceiptDigest(vps),
    approvalSha256: digest(approval),
    machineIdSha256: identity.machineIdSha256,
    bootId: identity.bootId,
    firewallSha256: record.firewallSha256,
    preparedAt: new Date(now).toISOString(),
    dockerStarted: false,
    ingressAuthorized: false,
  };
}

// Trusted callers must ensure daemon AND socket are inactive, no containerd
// tasks remain, the edge is closed and the boot gate is held. No defaults.
export function prepareVpsBootFirewall(
  vps,
  approval,
  identity,
  commands,
  assertOffline,
  clock = Date.now,
) {
  const guard = () => {
    validateVpsBootApproval(approval, vps, identity, clock());
    assertOffline();
  };
  guard();
  const record = validateVpsReceipt(vps, identity);
  prepareVmLabFirewall(record, commands, guard);
  guard();
  return preparation(vps, approval, identity, clock());
}

// A preparation from any previous boot or different approval is unusable.
// Live rule verification is mandatory; a receipt alone does not prove rules.
export function validateVpsBootPreparation(
  prepared,
  vps,
  approval,
  identity,
  rules,
  now = Date.now(),
) {
  const record = validateVpsBootApproval(approval, vps, identity, now);
  const timestamp = date(prepared.preparedAt);
  assert.ok(timestamp <= now);
  assert.deepEqual(prepared, preparation(vps, approval, identity, timestamp));
  assert.equal(firewallDigest(rules), record.firewallSha256);
  return record;
}
