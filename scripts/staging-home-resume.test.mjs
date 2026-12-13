import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'vitest';
import {
  createResumeIsolation,
  validateResumeApproval,
  receiptDigest,
} from './staging-home-resume.mjs';
import {
  assertVpsBootWiring,
  assertVpsOffline,
  assertVpsClosedUnits,
  parseVpsBootUnitSnapshot,
} from './staging-vps-boot-guardian.mjs';
import { firewallDigest } from './staging-home-acceptance.mjs';
import { prepareVmLabFirewall } from './staging-vm-lifecycle-policy.mjs';

const project = 'ovranto-staging-home';
const table = 'ovranto_staging_home';
const networkId = 'a'.repeat(64);
const bootId = '12345678-1234-1234-1234-123456789abc';
const now = Date.parse('2026-12-05T15:00:00Z');
function fixture() {
  const rows = [
    { table: { family: 'inet', name: table, handle: 1 } },
    ...Array.from({ length: 10 }, (_, i) => ({ rule: { handle: i + 2, expr: [{ value: i }] } })),
  ];
  const json = () => JSON.stringify({ nftables: rows });
  const record = { accepted: { networkId }, caddyUid: 997, firewallSha256: firewallDigest(json()) };
  const state = {
    identity: { networkId, bridge: 'br-aaaaaaaaaaaa', ifindex: 5 },
    observed: { containers: { api: { running: false }, postgres: { running: false } } },
  };
  let present = false,
    closed = true;
  const events = [];
  const commands = {
    listTables: () => (present ? [{ family: 'inet', name: table }] : []),
    checkRules: (rules) => {
      events.push('check');
      assert.match(rules, /^create table inet ovranto_staging_home\n/);
      assert.match(rules, /meta skuid 997/);
      assert.doesNotMatch(rules, /flush|delete/);
    },
    applyRules: () => {
      events.push('apply');
      present = true;
    },
    readRules: () => {
      assert.ok(present);
      return json();
    },
  };
  const inspect = () => structuredClone(state);
  const isolation = createResumeIsolation(record, commands, inspect, () => assert.ok(closed));
  return {
    record,
    rows,
    state,
    events,
    commands,
    isolation,
    present: (v) => (present = v),
    close: (v) => (closed = v),
    inspect,
  };
}
test('missing firewall is restored once while stopped and exact semantic digest remains valid across new kernel handles', async () => {
  const f = fixture();
  await f.isolation.check();
  assert.deepEqual(f.events, ['check', 'apply']);
  for (const row of f.rows) Object.values(row)[0].handle += 900;
  f.state.observed.containers.api.running = true;
  await f.isolation.check();
  assert.deepEqual(f.events, ['check', 'apply']);
  f.present(false);
  await assert.rejects(f.isolation.check(), /disappeared/);
  assert.deepEqual(f.events, ['check', 'apply']);
});
test('existing valid table is reused, drift is rejected without mutation', async () => {
  const f = fixture();
  f.present(true);
  await f.isolation.check();
  assert.deepEqual(f.events, []);
  f.rows[1].rule.expr[0].value = 99;
  await assert.rejects(f.isolation.check(), /differs/);
  assert.deepEqual(f.events, []);
});
test('missing firewall with running container or open ingress blocks before mutation', async () => {
  const f = fixture();
  f.state.observed.containers.api.running = true;
  await assert.rejects(f.isolation.check(), /running containers/);
  assert.deepEqual(f.events, []);
  const g = fixture();
  g.close(false);
  await assert.rejects(g.isolation.check());
  assert.deepEqual(g.events, []);
});
test('bridge drift, concurrent state changes and wrong restored rules fail closed', async () => {
  const f = fixture();
  await f.isolation.check();
  f.state.identity.ifindex++;
  await assert.rejects(f.isolation.check());
  const g = fixture();
  g.commands.checkRules = () => {
    g.state.observed.containers.api.running = true;
  };
  await assert.rejects(g.isolation.check());
  assert.deepEqual(g.events, []);
  const h = fixture();
  h.rows[2].rule.expr[0].value = -1;
  await assert.rejects(h.isolation.check(), /differs/);
  assert.deepEqual(h.events, ['check', 'apply']);
});
test('approval binds exact receipt, boot, identity and bounded one-hour expiry', () => {
  const { record } = fixture();
  const approval = {
    schemaVersion: 1,
    project,
    confirmation: 'RESUME_ACCEPTED_LOCAL_STAGING',
    receiptSha256: receiptDigest(record),
    bootId,
    approvalId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 1000).toISOString(),
  };
  validateResumeApproval(approval, record, bootId, now);
  for (const bad of [
    { ...approval, receiptSha256: '0'.repeat(64) },
    { ...approval, bootId: approval.approvalId },
    { ...approval, approvalId: '../../bad' },
    { ...approval, expiresAt: new Date(now).toISOString() },
    { ...approval, expiresAt: new Date(now + 3_600_000).toISOString() },
    { ...approval, autoBoot: true },
  ])
    assert.throws(() => validateResumeApproval(bad, record, bootId, now));
  assert.throws(() => validateResumeApproval(approval, { ...record, caddyUid: 998 }, bootId, now));
});
test('manual resume unit has no boot enablement or automatic retry', () => {
  const unit = readFileSync(
    new URL('../infra/services/ovranto-staging-home-resume.service', import.meta.url),
    'utf8',
  );
  assert.match(unit, /^Requisite=docker.service$/m);
  assert.match(unit, /^ExecStart=.*staging-home-resume.mjs resume-local$/m);
  assert.match(unit, /^AssertPathExists=\/etc\/ovranto\/staging-home\/resume-approved.json$/m);
  assert.match(unit, /^ReadWritePaths=\/etc\/ovranto\/staging-home$/m);
  assert.doesNotMatch(unit, /^\[Install\]|^ExecStartPre=|^ExecStop=|^Restart=/m);
});

test('VM lab offline preparation restores only missing accepted firewall and refuses drift', () => {
  const f = fixture();
  f.commands.caddyUid = () => 997;
  let offline = true;
  const guard = () => assert.ok(offline);
  prepareVmLabFirewall(f.record, f.commands, guard);
  assert.deepEqual(f.events, ['check', 'apply']);
  prepareVmLabFirewall(f.record, f.commands, guard);
  assert.deepEqual(f.events, ['check', 'apply']);
  f.rows[1].rule.expr[0].value++;
  assert.throws(() => prepareVmLabFirewall(f.record, f.commands, guard));
  assert.deepEqual(f.events, ['check', 'apply']);
  const g = fixture();
  g.commands.caddyUid = () => 997;
  g.commands.checkRules = () => {
    offline = false;
  };
  assert.throws(() => prepareVmLabFirewall(g.record, g.commands, guard));
  assert.deepEqual(g.events, []);
});
test('VM lab live lifecycle never restores a missing firewall', async () => {
  const f = fixture();
  const isolation = createResumeIsolation(f.record, f.commands, f.inspect, () => {}, {
    allowRestore: false,
  });
  await assert.rejects(isolation.check(), /prepared offline/);
  assert.deepEqual(f.events, []);
  f.present(true);
  await isolation.check();
  f.present(false);
  await assert.rejects(isolation.check());
  assert.deepEqual(f.events, []);
});

test('VPS offline guardian refuses missing socket or service ordering and any active runtime', () => {
  const guardian = 'ovranto-vps-boot-guardian.service';
  const show = (unit, property) =>
    property === 'ActiveState' ? (unit === 'containerd.service' ? 'active' : 'inactive') : guardian;
  assertVpsBootWiring(show);
  assertVpsOffline(show, () => '');
  for (const unit of ['docker.service', 'docker.socket']) {
    for (const property of ['Requires', 'After']) {
      assert.throws(() =>
        assertVpsOffline(
          (u, p) => (u === unit && p === property ? 'other.service' : show(u, p)),
          () => assert.fail('must not inspect tasks after missing dependency'),
        ),
      );
    }
    assert.throws(() =>
      assertVpsOffline(
        (u, p) => (u === unit && p === 'ActiveState' ? 'active' : show(u, p)),
        () => assert.fail('must not inspect tasks when Docker is active'),
      ),
    );
  }
  assert.throws(() => assertVpsOffline(show, () => 'running-task'));
  assert.throws(() =>
    assertVpsOffline(
      (u, p) => (u === 'containerd.service' && p === 'ActiveState' ? 'inactive' : show(u, p)),
      () => '',
    ),
  );
});

const expectedBootUnits = [
  'docker.service',
  'docker.socket',
  'caddy.service',
  'cloudflared.service',
  'ovranto-vps-private-edge.service',
  'ovranto-vps-connector.service',
  'ovranto-vps-connector-guardian.service',
  'ovranto-vm-lab-private-edge.service',
  'ovranto-vm-lab-connector.service',
  'ovranto-vm-lab-live-connector.service',
  'ovranto-vm-lab-connector-guardian.service',
  'ovranto-vm-lab-connector-rehearsal.service',
  'ovranto-vm-lab-connector-rehearsal-worker.service',
];
const bootGuardian = 'ovranto-vps-boot-guardian.service';
function bootUnitRows() {
  return expectedBootUnits.map((Id) => ({
    Id,
    Requires: Id.startsWith('docker.') ? bootGuardian + ' sysinit.target' : '',
    After: Id.startsWith('docker.') ? 'basic.target ' + bootGuardian : '',
    ActiveState: Id.startsWith('docker.') ? 'active' : 'inactive',
  }));
}
const serializeUnits = (rows) =>
  rows
    .map((row) =>
      Object.entries(row)
        .map(([k, v]) => k + '=' + v)
        .join('\n'),
    )
    .join('\n\n');

test('VPS closed-unit gate uses one fresh complete batch per call and does not cache it', () => {
  const rows = bootUnitRows();
  let calls = 0;
  const query = () => {
    calls++;
    return serializeUnits([...rows].reverse());
  };
  assertVpsClosedUnits(query);
  assert.equal(calls, 1);
  rows[2].ActiveState = 'active';
  assert.throws(() => assertVpsClosedUnits(query));
  assert.equal(calls, 2);
  rows[2].ActiveState = 'inactive';
  assertVpsClosedUnits(query);
  assert.equal(calls, 3);
  const show = parseVpsBootUnitSnapshot(query());
  assert.equal(show('docker.socket', 'After'), rows[1].After);
  assert.throws(() => show('other.service', 'ActiveState'));
});

test('VPS closed-unit batch rejects incomplete, ambiguous and malformed observations', () => {
  const rows = bootUnitRows();
  const good = serializeUnits(rows);
  for (const output of [
    '',
    serializeUnits(rows.slice(1)),
    serializeUnits([...rows, rows[0]]),
    serializeUnits([...rows.slice(1), { ...rows[0], Id: 'other.service' }]),
    good.replace('Id=docker.service', 'Id=docker.socket'),
    good.replace('Requires=' + bootGuardian, 'Other=' + bootGuardian),
    good.replace('ActiveState=active', 'ActiveState=active\nActiveState=inactive'),
    good.replace('ActiveState=inactive', 'ActiveState='),
    good.replace('ActiveState=inactive', 'ActiveState'),
    good + '\nUnexpected=property',
  ])
    assert.throws(() => assertVpsClosedUnits(() => output));
  assert.throws(() =>
    assertVpsClosedUnits(() => {
      throw new Error('systemctl failed');
    }),
  );
});

test('VPS batch rejects drift in either dependency edge or any closed service state', () => {
  for (const unit of ['docker.service', 'docker.socket']) {
    for (const property of ['Requires', 'After']) {
      const rows = bootUnitRows();
      rows.find((r) => r.Id === unit)[property] = 'other.service';
      assert.throws(() => assertVpsClosedUnits(() => serializeUnits(rows)));
    }
  }
  for (const unit of expectedBootUnits.slice(2)) {
    for (const state of ['active', 'activating', 'deactivating', 'failed', 'unknown']) {
      const rows = bootUnitRows();
      rows.find((r) => r.Id === unit).ActiveState = state;
      assert.throws(() => assertVpsClosedUnits(() => serializeUnits(rows)));
    }
  }
});

test('VPS candidate service and socket gates require guardian before either Docker entrypoint', () => {
  const read = (name) =>
    readFileSync(new URL('../infra/services/' + name, import.meta.url), 'utf8');
  const guardian = read('ovranto-vps-boot-guardian.service');
  const resume = read('ovranto-vps-resume.service');
  assert.match(guardian, /^Before=docker.service docker.socket$/m);
  assert.match(guardian, /^RuntimeDirectoryMode=0700$/m);
  assert.match(guardian, /^RemainAfterExit=yes$/m);
  assert.match(guardian, /^ExecStart=.*staging-vps-boot-guardian.mjs prepare-boot$/m);
  assert.match(resume, /^Requisite=docker.service ovranto-vps-boot-guardian.service$/m);
  assert.match(resume, /^After=docker.service ovranto-vps-boot-guardian.service$/m);
  assert.match(resume, /^ExecStart=.*staging-home-resume.mjs resume-vps$/m);
  for (const name of ['docker.service', 'docker.socket']) {
    const drop = read('vps-boot/' + name + '.d/90-ovranto-vps-boot.conf');
    assert.match(drop, /^Requires=ovranto-vps-boot-guardian.service$/m);
    assert.match(drop, /^After=ovranto-vps-boot-guardian.service$/m);
    assert.match(drop, /^ExecStartPre=.*staging-vps-boot-guardian.mjs check-prepared$/m);
    assert.doesNotMatch(drop, /systemctl start|docker compose|migrate/);
    if (name === 'docker.service') assert.match(drop, /^Wants=ovranto-vps-resume.service$/m);
    else {
      assert.doesNotMatch(drop, /Wants=ovranto-vps-resume/);
      assert.match(drop, /^DefaultDependencies=no$/m);
      assert.match(drop, /^Requires=sysinit.target$/m);
      assert.match(drop, /^After=sysinit.target$/m);
      assert.match(drop, /^Before=shutdown.target$/m);
      assert.match(drop, /^Conflicts=shutdown.target$/m);
    }
  }
  for (const unit of [guardian, resume])
    assert.doesNotMatch(unit, /^\[Install\]|^Restart=|^ExecStop=/m);
});

test('VPS privileged entrypoints reject untrusted checkout and arbitrary arguments', () => {
  for (const [script, args] of [
    ['staging-vps-boot-guardian.mjs', ['prepare-boot']],
    ['staging-vps-boot-guardian.mjs', ['check-prepared']],
    ['staging-vps-boot-guardian.mjs', ['prepare-boot', '/tmp/approval']],
    ['staging-home-resume.mjs', ['resume-vps']],
    ['staging-home-resume.mjs', ['resume-vps', '/tmp/receipt']],
  ]) {
    const result = spawnSync(process.execPath, ['scripts/' + script, ...args], {
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /rejected/);
  }
});
