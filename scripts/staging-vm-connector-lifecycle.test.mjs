import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { createConnectorApproval } from './staging-vm-connector-approval.mjs';
import {
  aclContract,
  aclTransition,
  validateRehearsalState,
  verifyFirewallState,
  workerArguments,
  hasRehearsalStopJob,
  rehearsalFailureCategory,
  rehearsalUnit,
  workerUnit,
} from './staging-vm-connector-lifecycle.mjs';
const uuid = '12345678-1234-1234-1234-123456789abc';
const now = Date.parse('2026-12-06T18:00:00.000Z');
function fixture() {
  const context = {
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
  };
  const approval = createConnectorApproval(context, now, '32345678-1234-1234-1234-123456789abc');
  return {
    approval,
    state: {
      schemaVersion: 1,
      kind: 'credential-free-rehearsal',
      approvalId: approval.approvalId,
      context,
    },
  };
}
test('ACL transitions grant only owner baseline, monitor exact grant, clean partial setup or disappeared edge without touching unrelated entries', () => {
  for (const kind of ['directory', 'socket']) {
    const c = aclContract(kind, 995);
    const base = { acl: c.baseline, mode: c.baselineMode };
    const grant = { acl: c.granted, mode: c.grantedMode };
    assert.equal(aclTransition(kind, 995, base, 'grant'), 'grant');
    assert.equal(aclTransition(kind, 995, grant, 'monitor'), 'valid');
    assert.equal(aclTransition(kind, 995, grant, 'cleanup'), 'revoke');
    assert.equal(aclTransition(kind, 995, base, 'cleanup'), 'unchanged');
    assert.equal(aclTransition(kind, 995, null, 'cleanup'), 'absent');
    for (const wrong of [
      { ...grant, acl: grant.acl + '\nuser:123:rwx' },
      { ...grant, mode: 0o777 },
      { ...base, mode: 0o777 },
    ])
      for (const phase of ['grant', 'monitor', 'cleanup'])
        assert.throws(() => aclTransition(kind, 995, wrong, phase));
    assert.throws(() => aclTransition(kind, 995, grant, 'grant'));
    assert.throws(() => aclTransition(kind, 995, base, 'monitor'));
    assert.throws(() => aclTransition(kind, 995, null, 'monitor'));
    assert.throws(() => aclTransition(kind, 995, null, 'grant'));
  }
});
test('cleanup state binds consumed approval even after its five-minute activation window; rejects substituted state or authorization', () => {
  const { state, approval } = fixture();
  validateRehearsalState(state, approval);
  for (const mutate of [
    (s) => (s.approvalId = uuid),
    (s) => (s.kind = 'live'),
    (s) => (s.context.socket.ino = '99'),
    (s) => (s.context.connectorUid = 997),
    (s) => (s.context.configurationVersion = 6),
    (s) => (s.ingressAuthorized = true),
  ]) {
    const bad = structuredClone(state);
    mutate(bad);
    assert.throws(() => validateRehearsalState(bad, approval));
  }
  assert.throws(() =>
    validateRehearsalState(state, { ...approval, confirmation: 'START_PRODUCTION' }),
  );
});
test('firewall cleanup removes only exact recorded policy from this rehearsal', () => {
  const { state } = fixture();
  const policy = 'fixture exact nft policy';
  const f = {
    schemaVersion: 1,
    approvalId: state.approvalId,
    policySha256: createHash('sha256').update(policy).digest('hex'),
  };
  verifyFirewallState(f, state, policy);
  assert.throws(() => verifyFirewallState(f, state, policy + ' drift'));
  assert.throws(() => verifyFirewallState({ ...f, approvalId: uuid }, state, policy));
  assert.throws(() => verifyFirewallState({ ...f, extra: true }, state, policy));
});
test('rehearsal unit is manually bounded, requires fresh owner approval, and supervises a credential-free sandbox only', () => {
  const unit = readFileSync(new URL('../infra/services/' + rehearsalUnit, import.meta.url), 'utf8');
  assert.match(unit, /^Requisite=ovranto-vm-lab-private-edge.service docker.service$/m);
  assert.match(
    unit,
    /^AssertPathExists=\/etc\/ovranto\/staging-home\/vm-lab-connector-approved.json$/m,
  );
  assert.match(unit, /^RuntimeMaxSec=120$/m);
  assert.match(unit, /^ExecStopPost=.* cleanup-rehearsal$/m);
  assert.match(unit, /^Restart=no$/m);
  assert.match(unit, /^KillMode=mixed$/m);
  assert.match(unit, /^TimeoutStopSec=45s$/m);
  assert.doesNotMatch(unit, /^KillMode=control-group$/m);
  assert.doesNotMatch(
    unit,
    /^\[Install\]|^WantedBy=|^Requires=|^Wants=|^LoadCredential=|^ExecStart=.*cloudflared/m,
  );
  const args = workerArguments();
  assert.equal(args[0], '--unit=' + workerUnit);
  assert.deepEqual(args.slice(-2), ['/usr/bin/sleep', '75']);
  assert.ok(args.includes('--property=User=ovranto-tunnel'));
  assert.ok(args.includes('--property=IPAddressDeny=any'));
  assert.ok(args.includes('--property=BindsTo=' + rehearsalUnit));
  assert.deepEqual(
    args.filter((a) => a.startsWith('--property=RuntimeMaxSec=')),
    ['--property=RuntimeMaxSec=75s'],
  );
  assert.ok(!args.includes('--wait'));
  assert.ok(!args.includes('--pipe'));
  assert.ok(!args.some((a) => /cloudflared|token|credential/i.test(a)));
  const candidate = readFileSync(
    new URL('../infra/services/ovranto-vm-lab-connector.service', import.meta.url),
    'utf8',
  );
  assert.match(candidate, /^ExecStartPre=\/usr\/bin\/false$/m);
});

test('ordered systemd stop recognizes only this supervisor stop job while worker stops first', () => {
  assert.equal(
    hasRehearsalStopJob(`123 ${workerUnit} stop running\n124 ${rehearsalUnit} stop waiting`),
    true,
  );
  assert.equal(hasRehearsalStopJob(`124 ${rehearsalUnit} stop running`), true);
  for (const output of [
    '',
    `123 ${workerUnit} stop running`,
    `124 ${rehearsalUnit} start running`,
    `124 ${rehearsalUnit} restart waiting`,
    `124 ${rehearsalUnit}.other stop waiting`,
    `bad ${rehearsalUnit} stop waiting`,
    `124 ${rehearsalUnit} stop unknown`,
  ])
    assert.equal(hasRehearsalStopJob(output), false);
});

test('failure diagnostics expose only fixed categories, never child args, stderr or assertion values', () => {
  assert.equal(
    rehearsalFailureCategory({ signal: 'SIGTERM', stderr: 'secret-token' }),
    'child-sigterm',
  );
  assert.equal(
    rehearsalFailureCategory({ signal: 'SIGKILL', message: 'private' }),
    'child-sigkill',
  );
  assert.equal(
    rehearsalFailureCategory({ code: 'ERR_ASSERTION', actual: 'private-token' }),
    'assertion',
  );
  assert.equal(rehearsalFailureCategory({ status: 1, message: 'private-command' }), 'child-exit');
  assert.equal(rehearsalFailureCategory({ code: 'secret-token' }), 'other');
  assert.equal(rehearsalFailureCategory({ code: 'ENOENT' }), 'missing');
  assert.equal(rehearsalFailureCategory({ code: 'ETIMEDOUT' }), 'timeout');
});
