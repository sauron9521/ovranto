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
  validateLoadedCredentialLayout,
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

test('accepts only the observed systemd 255 named-user credential ACL on read-only tmpfs', () => {
  const directory = '/run/credentials/fixture.service';
  const uid = 995;
  const dir = {
    uid: 0,
    gid: 0,
    mode: 0o40550,
    nlink: 2,
    isDirectory: () => true,
    isSymbolicLink: () => false,
  };
  const file = {
    uid: 0,
    gid: 0,
    mode: 0o100440,
    nlink: 1,
    size: 21,
    isFile: () => true,
    isSymbolicLink: () => false,
  };
  const dirAcl = 'user::r-x\nuser:995:r-x\ngroup::---\nmask::r-x\nother::---';
  const fileAcl = 'user::r--\nuser:995:r--\ngroup::---\nmask::r--\nother::---';
  const entry = {
    target: directory,
    fstype: 'tmpfs',
    options:
      'ro,nosuid,nodev,noexec,relatime,nosymfollow,size=1024k,nr_inodes=1024,mode=700,inode64,noswap',
  };
  const mount = (e = entry) => JSON.stringify({ filesystems: [e] });
  const verify = (d = dir, f = file, da = dirAcl, fa = fileAcl, m = mount(), u = uid) =>
    validateLoadedCredentialLayout(directory, u, d, f, da, fa, m);
  verify();
  for (const d of [
    { ...dir, mode: 0o40750 },
    { ...dir, gid: 987 },
    { ...dir, uid: 995 },
    { ...dir, nlink: 3 },
    { ...dir, isSymbolicLink: () => true },
  ])
    assert.throws(() => verify(d));
  for (const f of [
    { ...file, mode: 0o100640 },
    { ...file, mode: 0o100444 },
    { ...file, uid: 995 },
    { ...file, gid: 987 },
    { ...file, nlink: 2 },
    { ...file, size: 0 },
    { ...file, size: 4097 },
    { ...file, isSymbolicLink: () => true },
  ])
    assert.throws(() => verify(dir, f));
  for (const bad of [
    fileAcl.replace('user:995:', 'user:996:'),
    fileAcl.replace('group::---', 'group::r--'),
    fileAcl.replace('other::---', 'other::r--'),
    fileAcl.replace('mask::r--', 'mask::rw-'),
    fileAcl + '\nuser:996:r--',
    fileAcl.replace('user:995:r--\n', ''),
  ])
    assert.throws(() => verify(dir, file, dirAcl, bad));
  for (const bad of [
    dirAcl.replace('user:995:r-x', 'user:995:rwx'),
    dirAcl.replace('group::---', 'group::r-x'),
    dirAcl + '\ndefault:user::rwx',
  ])
    assert.throws(() => verify(dir, file, bad));
  for (const e of [
    { ...entry, target: '/run/credentials' },
    { ...entry, fstype: 'ext4' },
    { ...entry, options: entry.options.replace('ro,', 'rw,') },
    ...['nosuid', 'nodev', 'noexec', 'nosymfollow', 'noswap'].map((flag) => ({
      ...entry,
      options: entry.options
        .split(',')
        .filter((x) => x !== flag)
        .join(','),
    })),
  ])
    assert.throws(() => verify(dir, file, dirAcl, fileAcl, mount(e)));
  assert.throws(() => verify(dir, file, dirAcl, fileAcl, mount(), 996));
});
