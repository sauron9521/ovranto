import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { createLiveConnectorApproval } from './staging-vm-live-connector-approval.mjs';
import {
  guardianUnit,
  liveWorkerUnit,
  verifyGuardianUnit,
  verifyLiveWorkerUnit,
  validateActiveState,
  createWorkerReady,
  validateWorkerReady,
  hasGuardianStopJob,
} from './staging-vm-live-connector-guardian.mjs';
const now = Date.parse('2026-12-06T18:00:00.000Z');
const uuid = '12345678-1234-1234-1234-123456789abc';
const approvalId = '32345678-1234-1234-1234-123456789abc';
const read = (name) => readFileSync(new URL('../infra/services/' + name, import.meta.url), 'utf8');
function fixture() {
  const context = {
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
  const approval = createLiveConnectorApproval(context, now, approvalId);
  const state = {
    schemaVersion: 1,
    approvalId,
    guardianInvocation: '4'.repeat(32),
    startedAt: new Date(now + 1000).toISOString(),
    deadlineAt: new Date(now + 781000).toISOString(),
    context,
  };
  return { approval, state };
}
test('manual guardian and worker exact unit contracts; candidate stays blocked', () => {
  const g = read(guardianUnit),
    w = read(liveWorkerUnit),
    c = read('ovranto-vm-lab-connector.service');
  verifyGuardianUnit(g);
  verifyLiveWorkerUnit(w, c);
  assert.match(c, /^ExecStartPre=\/usr\/bin\/false$/m);
  assert.doesNotMatch(g, /^LoadCredential=|^\[Install\]/m);
  assert.match(w, /^LoadCredential=tunnel-token:\/etc\/ovranto\/tunnel-credentials\/token$/m);
  assert.match(w, /^BindsTo=ovranto-vm-lab-connector-guardian.service$/m);
  assert.match(w, /^AssertPathExists=.*worker-ready.json$/m);
  assert.match(w, /^ExecStartPre=\+.* worker-gate$/m);
  assert.equal(read('ovranto-vm-lab-live-connector.yml'), '{}\n');
  for (const bad of [
    g + '\nExecStartPost=/usr/bin/true\n',
    g.replace('KillMode=mixed', 'KillMode=control-group'),
    g.replace('RuntimeMaxSec=900', 'RuntimeMaxSec=infinity'),
    g + '\n[Install]\nWantedBy=multi-user.target\n',
  ])
    assert.throws(() => verifyGuardianUnit(bad));
  for (const bad of [
    w.replace(' worker-gate', ' cleanup-local'),
    w.replace('BindsTo=', 'Wants='),
    w.replace('IPAddressDeny=any', 'IPAddressDeny=none'),
    w.replace('RuntimeMaxSec=780', 'RuntimeMaxSec=infinity'),
    w + '\nExecStartPost=/usr/bin/true\n',
    w + '\n[Install]\nWantedBy=multi-user.target\n',
    w.replace(' worker-gate', ' worker-gate\\\n#comment\n true'),
  ])
    assert.throws(() => verifyLiveWorkerUnit(bad, c));
});
test('active journal and worker-start permit bind consumed live consent, guardian invocation and exact bounded time', () => {
  const { state, approval } = fixture();
  validateActiveState(state, approval);
  for (const mutate of [
    (s) => (s.approvalId = uuid),
    (s) => (s.guardianInvocation = '0'.repeat(32)),
    (s) => (s.deadlineAt = new Date(now + 900000).toISOString()),
    (s) => (s.context.connectorContext.socket.ino = '99'),
    (s) => (s.context.workerGateSha256 = '0'.repeat(64)),
  ]) {
    const bad = structuredClone(state);
    mutate(bad);
    assert.throws(() => validateActiveState(bad, approval));
  }
  const t = now + 2000,
    ready = createWorkerReady(state, t);
  validateWorkerReady(ready, state, t);
  assert.throws(() => validateWorkerReady(ready, state, t + 30000));
  assert.throws(() => validateWorkerReady(ready, state, t - 1));
  assert.throws(() =>
    validateWorkerReady({ ...ready, guardianInvocation: '5'.repeat(32) }, state, t),
  );
  assert.throws(() => validateWorkerReady({ ...ready, approvalId: uuid }, state, t));
  assert.throws(() =>
    validateWorkerReady({ ...ready, expiresAt: new Date(t + 30001).toISOString() }, state, t),
  );
  assert.throws(() => createWorkerReady(state, now + 780000));
});
test('only a queued/running guardian stop is an ordered cancellation', () => {
  assert.equal(
    hasGuardianStopJob(`12 ${liveWorkerUnit} stop running\n13 ${guardianUnit} stop waiting`),
    true,
  );
  assert.equal(hasGuardianStopJob(`13 ${guardianUnit} stop running`), true);
  for (const s of [
    '',
    `12 ${liveWorkerUnit} stop running`,
    `13 ${guardianUnit} start running`,
    `13 ${guardianUnit} restart waiting`,
    `13 ${guardianUnit}.other stop running`,
  ])
    assert.equal(hasGuardianStopJob(s), false);
});
