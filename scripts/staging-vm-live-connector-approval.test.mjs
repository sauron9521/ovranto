import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  createConnectorApproval,
  validateConnectorApproval,
  connectorApprovalName,
  consumeConnectorApproval,
} from './staging-vm-connector-approval.mjs';
import {
  createLiveConnectorApproval,
  validateLiveConnectorApproval,
  liveConnectorApprovalName,
  liveConnectorApprovalMaxMs,
  liveConnectorRuntimeSeconds,
  consumeLiveConnectorApproval,
} from './staging-vm-live-connector-approval.mjs';
const now = Date.parse('2026-12-06T18:00:00.000Z');
const uuid = '12345678-1234-1234-1234-123456789abc';
const approvalId = '32345678-1234-1234-1234-123456789abc';
function fixture() {
  return {
    connectorContext: {
      receiptSha256: 'a'.repeat(64),
      firewallSha256: 'b'.repeat(64),
      reviewSha256: 'c'.repeat(64),
      caSha256: 'd'.repeat(64),
      edgeConfigSha256: 'e'.repeat(64),
      connectorUnitSha256: 'f'.repeat(64),
      connectorBinarySha256: '1'.repeat(64),
      tunnelTokenSha256: '2'.repeat(64),
      uuid,
      bootId: '22345678-1234-1234-1234-123456789abc',
      edgeInvocation: '3'.repeat(32),
      directory: { dev: '42', ino: '17' },
      socket: { dev: '42', ino: '18' },
      caddyUid: 996,
      connectorUid: 995,
      configurationVersion: 5,
    },
    guardianUnitSha256: '4'.repeat(64),
    guardianCodeSha256: '5'.repeat(64),
    workerUnitSha256: '6'.repeat(64),
    workerGateSha256: '7'.repeat(64),
    workerConfigSha256: '8'.repeat(64),
    portPolicySha256: '9'.repeat(64),
  };
}
test('live approval binds exact owner-only synthetic context and all separately reviewed activation artifacts', () => {
  const c = fixture();
  const a = createLiveConnectorApproval(c, now, approvalId);
  validateLiveConnectorApproval(a, c, now);
  assert.equal(a.runtimeMaxSeconds, liveConnectorRuntimeSeconds);
  assert.equal(Date.parse(a.expiresAt) - now, liveConnectorApprovalMaxMs);
  for (const key of Object.keys(c)) {
    const changed = structuredClone(c);
    if (key === 'connectorContext') changed.connectorContext.configurationVersion++;
    else changed[key] = '0'.repeat(64);
    assert.throws(() => validateLiveConnectorApproval(a, changed, now), key);
  }
  for (const mutate of [
    (x) => (x.ownerOnly = false),
    (x) => (x.syntheticOnly = false),
    (x) => (x.productionAuthorized = true),
    (x) => x.runtimeMaxSeconds++,
    (x) => (x.confirmation = 'START_BOUNDED_VM_CONNECTOR_ONLY'),
    (x) => (x.scope = 'public'),
    (x) => (x.expiresAt = new Date(now + 300001).toISOString()),
    (x) => (x.issuedAt = new Date(now + 1).toISOString()),
    (x) => (x.extra = true),
  ]) {
    const changed = structuredClone(a);
    mutate(changed);
    assert.throws(() => validateLiveConnectorApproval(changed, c, now));
  }
  assert.throws(() => validateLiveConnectorApproval(a, c, now + liveConnectorApprovalMaxMs));
  assert.throws(() =>
    createLiveConnectorApproval(
      { ...c, workerUnitSha256: c.connectorContext.connectorUnitSha256 },
      now,
      approvalId,
    ),
  );
});
test('rehearsal and live scopes cannot consume one another even with the same ID and current local context', () => {
  const c = fixture();
  const live = createLiveConnectorApproval(c, now, approvalId);
  const rehearsal = createConnectorApproval(c.connectorContext, now, approvalId);
  assert.throws(() => validateLiveConnectorApproval(rehearsal, c, now));
  assert.throws(() => validateConnectorApproval(live, c.connectorContext, now));
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-live-approval-'));
  const lp = join(dir, liveConnectorApprovalName),
    rp = join(dir, connectorApprovalName);
  try {
    writeFileSync(lp, JSON.stringify(rehearsal), { mode: 0o600 });
    writeFileSync(rp, JSON.stringify(live), { mode: 0o600 });
    assert.throws(() => consumeLiveConnectorApproval(dir, c, now));
    assert.throws(() => consumeConnectorApproval(dir, c.connectorContext, now));
    assert.ok(existsSync(lp) && existsSync(rp));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('live one-use record refuses replay and interrupted hardlink without consuming a second approval', () => {
  const c = fixture();
  const a = createLiveConnectorApproval(c, now, approvalId);
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-live-consume-'));
  const path = join(dir, liveConnectorApprovalName),
    used = join(dir, 'vm-lab-live-connector-consumed-' + approvalId + '.json');
  try {
    writeFileSync(path, JSON.stringify(a), { mode: 0o600 });
    assert.deepEqual(consumeLiveConnectorApproval(dir, c, now), a);
    assert.ok(!existsSync(path));
    assert.deepEqual(JSON.parse(readFileSync(used, 'utf8')), a);
    writeFileSync(path, JSON.stringify(a), { mode: 0o600 });
    assert.throws(() => consumeLiveConnectorApproval(dir, c, now));
    assert.ok(existsSync(path));
    rmSync(used);
    linkSync(path, used);
    assert.throws(() => consumeLiveConnectorApproval(dir, c, now));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
