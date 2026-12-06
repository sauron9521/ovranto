// Separate owner authorization for an accepted synthetic KVM lab.
// This module cannot grant home lifecycle, automatic boot or ingress authority.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateInstallProfile } from './staging-vm-install-profile.mjs';
import { validateAcceptedHome } from './staging-home-lifecycle.mjs';
import { firewallDigest } from './staging-home-acceptance.mjs';
import { homeFilterCandidate } from './staging-home-filter.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const table = 'ovranto_staging_home';
export const vmLabApprovalName = 'vm-lab-lifecycle-approved.json';
export const vmLabReceiptDigest = (lab) =>
  createHash('sha256').update(JSON.stringify(lab)).digest('hex');

export function validateVmLabReceipt(lab, identity) {
  exact(lab, ['profile', 'lab', 'receipt', 'homeLifecycleAuthorized', 'ingressAuthorized']);
  assert.equal(lab.profile, 'INF09c-bounded-vm');
  assert.equal(lab.homeLifecycleAuthorized, false);
  assert.equal(lab.ingressAuthorized, false);
  const record = lab.receipt;
  validateInstallProfile(
    {
      confirmation: 'INSTALL_SIGNED_VM_LAB_ONLY',
      directory: '/etc/ovranto/staging-home/inputs',
      release: record.request,
      lab: lab.lab,
    },
    'vm-lab',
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
  assert.equal(new Date(record.acceptedAt).toISOString(), record.acceptedAt);
  assert.equal(record.scope, 'LOCAL_INSTALL_ONLY');
  assert.equal(record.ingressEnabled, false);
  assert.equal(record.bootAuthorized, false);
  validateAcceptedHome(record.accepted);
  assert.equal(record.accepted.sourceSha, record.request.target.sourceSha);
  exact(record.rollback, ['runId', 'runAttempt', 'workflowSha']);
  assert.equal(record.rollback.runId, record.request.rollbackRunId);
  assert.equal(record.rollback.workflowSha, record.request.rollbackWorkflowSha);
  assert.ok(Number.isSafeInteger(record.rollback.runAttempt) && record.rollback.runAttempt > 0);
  assert.match(record.firewallSha256, /^[a-f0-9]{64}$/);
  assert.ok(
    Number.isSafeInteger(record.caddyUid) && record.caddyUid > 0 && record.caddyUid < 4294967295,
  );
  assert.equal(identity.virtualization, 'kvm');
  assert.equal(identity.uuid, lab.lab.uuid);
  assert.equal(identity.diskCapacityBytes, lab.lab.diskCapacityBytes);
  assert.match(identity.bootId, uuid);
  return record;
}

export function validateVmLabLifecycleApproval(approval, lab, identity, action, now = Date.now()) {
  validateVmLabReceipt(lab, identity);
  assert.ok(['prepare-boot', 'resume', 'maintenance'].includes(action));
  exact(approval, [
    'schemaVersion',
    'project',
    'confirmation',
    'action',
    'receiptSha256',
    'uuid',
    'bootId',
    'approvalId',
    'issuedAt',
    'expiresAt',
  ]);
  assert.equal(approval.schemaVersion, 1);
  assert.equal(approval.project, 'ovranto-staging-home');
  assert.equal(approval.confirmation, 'OPERATE_ACCEPTED_VM_LAB_ONLY');
  assert.equal(approval.action, action);
  assert.equal(approval.receiptSha256, vmLabReceiptDigest(lab));
  assert.equal(approval.uuid, identity.uuid);
  assert.equal(approval.bootId, identity.bootId);
  assert.match(approval.approvalId, uuid);
  const issued = Date.parse(approval.issuedAt),
    expires = Date.parse(approval.expiresAt);
  assert.equal(new Date(issued).toISOString(), approval.issuedAt);
  assert.equal(new Date(expires).toISOString(), approval.expiresAt);
  assert.ok(issued <= now && now < expires && expires - issued <= 3_600_000);
  if (action === 'prepare-boot') assert.notEqual(identity.bootId, lab.lab.bootId);
}

// No Docker access here. Operator must establish that daemon AND socket are
// stopped, and keep the existing boot guard closed. Existing drift is refused.
export function prepareVmLabFirewall(record, commands, assertOffline) {
  const present = () => commands.listTables().some((t) => t.family === 'inet' && t.name === table);
  assertOffline();
  assert.equal(commands.caddyUid(), record.caddyUid);
  if (!present()) {
    const rules =
      'create table inet ' +
      table +
      '\n' +
      homeFilterCandidate({
        caddyUid: record.caddyUid,
        networkId: record.accepted.networkId,
      });
    commands.checkRules(rules);
    assertOffline();
    assert.equal(present(), false);
    commands.applyRules(rules);
  }
  assertOffline();
  assert.equal(firewallDigest(commands.readRules()), record.firewallSha256);
  assertOffline();
}

// Successful offline preparation, distinct from a consumed operation approval.
export function vmLabFirewallPreparation(lab, identity, now = Date.now()) {
  const record = validateVmLabReceipt(lab, identity);
  assert.notEqual(identity.bootId, lab.lab.bootId);
  return {
    schemaVersion: 1,
    profile: 'INF09c-bounded-vm',
    uuid: identity.uuid,
    bootId: identity.bootId,
    receiptSha256: vmLabReceiptDigest(lab),
    firewallSha256: record.firewallSha256,
    preparedAt: new Date(now).toISOString(),
    bootAuthorized: false,
    ingressAuthorized: false,
  };
}

export function validateVmLabFirewallPreparation(preparation, lab, identity, now = Date.now()) {
  const prepared = Date.parse(preparation.preparedAt);
  assert.ok(Number.isFinite(prepared) && prepared <= now);
  assert.deepEqual(preparation, vmLabFirewallPreparation(lab, identity, prepared));
}
