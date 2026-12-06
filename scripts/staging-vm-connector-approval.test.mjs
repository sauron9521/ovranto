import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { homeRoutes } from './staging-home-tunnel.mjs';
import {
  connectorApprovalName,
  connectorApprovalMaxMs,
  connectorRuntimeSeconds,
  createConnectorApproval,
  validateConnectorApproval,
  verifyConnectorToken,
  consumeConnectorApproval,
  collectReviewedConnectorContext,
} from './staging-vm-connector-approval.mjs';
const now = Date.parse('2026-12-06T18:00:00.000Z');
const uuid = '12345678-1234-1234-1234-123456789abc';
const bootId = '22345678-1234-1234-1234-123456789abc';
const approvalId = '32345678-1234-1234-1234-123456789abc';
function context() {
  return {
    receiptSha256: 'a'.repeat(64),
    firewallSha256: 'b'.repeat(64),
    reviewSha256: 'c'.repeat(64),
    caSha256: 'd'.repeat(64),
    edgeConfigSha256: 'e'.repeat(64),
    connectorUnitSha256: 'f'.repeat(64),
    connectorBinarySha256: '1'.repeat(64),
    tunnelTokenSha256: '2'.repeat(64),
    uuid,
    bootId,
    edgeInvocation: '3'.repeat(32),
    directory: { dev: '42', ino: '17' },
    socket: { dev: '42', ino: '18' },
    caddyUid: 996,
    connectorUid: 995,
    configurationVersion: 5,
  };
}
function review() {
  return {
    accountId: 'a'.repeat(32),
    tunnelId: uuid,
    teamName: 'fixture',
    audiences: Object.fromEntries(
      Object.keys(homeRoutes).map((h, i) => [h, String(i + 1).repeat(64)]),
    ),
    allowedEmails: Object.fromEntries(
      Object.keys(homeRoutes).map((h) => [h, ['owner@example.test']]),
    ),
  };
}
test('approval is exact, short-lived, bounded and tied to every live identity', () => {
  const c = context();
  const a = createConnectorApproval(c, now, approvalId);
  validateConnectorApproval(a, c, now);
  assert.equal(a.runtimeMaxSeconds, connectorRuntimeSeconds);
  assert.equal(Date.parse(a.expiresAt) - now, connectorApprovalMaxMs);
  for (const key of Object.keys(c)) {
    const changed = structuredClone(c);
    if (typeof changed[key] === 'string') changed[key] = 'x' + changed[key];
    else if (typeof changed[key] === 'number') changed[key]++;
    else changed[key].ino = '99';
    assert.throws(() => validateConnectorApproval(a, changed, now), key);
  }
  for (const mutate of [
    (a) => {
      a.expiresAt = new Date(now + connectorApprovalMaxMs + 1).toISOString();
    },
    (a) => {
      a.issuedAt = new Date(now + 1).toISOString();
    },
    (a) => {
      a.runtimeMaxSeconds = 3600;
    },
    (a) => {
      a.confirmation = 'START_PRODUCTION';
    },
    (a) => {
      a.ingressAuthorized = true;
    },
    (a) => {
      a.approvalId = 'invalid';
    },
    (a) => {
      a.context.connectorUid = a.context.caddyUid;
    },
  ]) {
    const changed = structuredClone(a);
    mutate(changed);
    assert.throws(() => validateConnectorApproval(changed, c, now));
  }
  assert.throws(() => validateConnectorApproval(a, c, now + connectorApprovalMaxMs));
});
test('token format binds reviewed account and tunnel, rejects custom endpoint and malformed base64', () => {
  const r = review();
  const raw = { a: r.accountId, t: r.tunnelId, s: Buffer.alloc(32, 42).toString('base64') };
  const encode = (x) => Buffer.from(JSON.stringify(x)).toString('base64');
  assert.equal(verifyConnectorToken(encode(raw), r), undefined);
  for (const bad of [
    { ...raw, a: 'b'.repeat(32) },
    { ...raw, t: bootId },
    { ...raw, e: 'custom.invalid' },
    { ...raw, s: 'abc' },
    { ...raw, extra: true },
  ])
    assert.throws(() => verifyConnectorToken(encode(bad), r));
  assert.throws(() => verifyConnectorToken(encode(raw) + '!', r));
});
test('consumption is exclusive, durable and refuses a replay or interrupted hardlink', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ovranto-connector-approval-'));
  const path = join(dir, connectorApprovalName);
  const consumed = join(dir, 'vm-lab-connector-consumed-' + approvalId + '.json');
  const c = context(),
    a = createConnectorApproval(c, now, approvalId);
  try {
    writeFileSync(path, JSON.stringify(a), { mode: 0o600 });
    assert.deepEqual(consumeConnectorApproval(dir, c, now), a);
    assert.equal(existsSync(path), false);
    assert.deepEqual(JSON.parse(readFileSync(consumed, 'utf8')), a);
    writeFileSync(path, JSON.stringify(a), { mode: 0o600 });
    assert.throws(() => consumeConnectorApproval(dir, c, now));
    assert.equal(existsSync(path), true);
    rmSync(path);
    rmSync(consumed);
    writeFileSync(path, JSON.stringify(a), { mode: 0o600 });
    linkSync(path, consumed);
    assert.throws(() => consumeConnectorApproval(dir, c, now));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('fresh audit is bracketed by identical local state and exact owner input; no mutation or authorization on drift', async () => {
  const r = review();
  const inputs = { reviewBytes: JSON.stringify(r), readToken: 'fixture' };
  const c = context();
  const local = { ...c };
  delete local.configurationVersion;
  const result = {
    scope: 'home-staging-access',
    checkedHosts: 5,
    configurationVersion: 5,
    deploymentAuthorized: false,
  };
  const deps = {
    collect: () => structuredClone(local),
    audit: async () => result,
    readInputs: () => ({ ...inputs }),
  };
  assert.deepEqual(await collectReviewedConnectorContext(deps), c);
  let calls = 0;
  await assert.rejects(
    collectReviewedConnectorContext({
      ...deps,
      collect: () => ({ ...local, edgeInvocation: String(++calls).repeat(32) }),
    }),
  );
  calls = 0;
  await assert.rejects(
    collectReviewedConnectorContext({
      ...deps,
      readInputs: () => ({ ...inputs, readToken: String(++calls) }),
    }),
  );
  await assert.rejects(
    collectReviewedConnectorContext({
      ...deps,
      audit: async () => ({ ...result, configurationVersion: 0 }),
    }),
  );
  await assert.rejects(
    collectReviewedConnectorContext({
      ...deps,
      audit: async () => ({ ...result, deploymentAuthorized: true }),
    }),
  );
  r.allowedEmails[Object.keys(homeRoutes)[0]].push('extra@example.test');
  await assert.rejects(
    collectReviewedConnectorContext({
      ...deps,
      readInputs: () => ({ ...inputs, reviewBytes: JSON.stringify(r) }),
    }),
  );
});
