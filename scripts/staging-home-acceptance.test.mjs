import { validateCollectedVpsAdmission } from './staging-vps-connector-guardian.mjs';
import {
  validateRunningWorkerObservation,
  assertStoppedWorkerObservation,
} from './staging-vps-host-controller.mjs';
import {
  finalizeVpsGuardianRecords,
  composeVpsGuardianAdapters,
} from './staging-vps-guardian-integration.mjs';
import {
  createVpsWorkerReady,
  validateVpsWorkerReady,
  workerStartRecord,
} from './staging-vps-worker-gate.mjs';
import {
  createVpsGuardianState,
  validateVpsGuardianOwnership,
  consumeVpsGuardianState,
  readVpsGuardianOwnership,
  approvalName,
  activeName,
} from './staging-vps-guardian-state.mjs';
import { runVpsGuardianSession } from './staging-vps-guardian-session.mjs';
import { validateVpsOriginApproval, originRuntimeSeconds } from './staging-vps-private-edge.mjs';
import {
  auditVpsConnectorAdmission,
  validateVpsConnectorLease,
  validateVpsEdgeContext,
} from './staging-vps-edge-policy.mjs';
import { homeRoutes, homeTunnelCandidate } from './staging-home-tunnel.mjs';
import { verifyVpsRecoveryReview } from './staging-vps-recovery-gate.mjs';
import { createHash as recoveryHash } from 'node:crypto';
import { validateVpsRecoveryEvidence } from './staging-vps-recovery-policy.mjs';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { mkdtempSync, readFileSync, lstatSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  homeAppAddresses,
  homeSubnet,
  homeGateway,
  homeDynamicRange,
} from './staging-home-addresses.mjs';
import { components } from './full-stack-release.mjs';
import { validateVmLabEdgeApproval } from './staging-vm-private-edge.mjs';
import { inspectResumeRuntime } from './staging-home-resume.mjs';
import {
  validateVmLabReceipt,
  validateVmLabLifecycleApproval,
  vmLabReceiptDigest,
  vmLabFirewallPreparation,
  validateVmLabFirewallPreparation,
} from './staging-vm-lifecycle-policy.mjs';
import { canonicalRepository, legacyRepository, artifactIdentity } from './repository-identity.mjs';
import {
  projectRuntime,
  buildLocalAcceptance,
  validateLocalAcceptance,
  validateRunningAcceptance,
  firewallDigest,
  writeLocalAcceptance,
  acceptancePublication,
} from './staging-home-acceptance.mjs';
import {
  validateVpsReceipt,
  vpsReceiptDigest,
  validateVpsBootApproval,
  prepareVpsBootFirewall,
  validateVpsBootPreparation,
} from './staging-vps-lifecycle-policy.mjs';
const project = 'ovranto-staging-home';
const services = ['postgres', 'redis', 'mailpit', 'api', 'landing', 'web', 'trainer', 'admin'];
const dependencies = {
  ...parse(
    readFileSync(new URL('../infra/docker/compose.staging.stateful.yaml', import.meta.url), 'utf8'),
  ).services,
  ...parse(
    readFileSync(new URL('../infra/docker/compose.staging.mail.yaml', import.meta.url), 'utf8'),
  ).services,
};
function fixture() {
  const release = (artifactRepository, digit, run) => ({
    currentRepository: canonicalRepository,
    artifactRepository,
    sourceSha: digit.repeat(40),
    releaseRunId: String(run),
    publishSha: (digit === 'a' ? 'c' : 'd').repeat(40),
    publishRun: String(run + 1),
  });
  const request = {
    project,
    confirmation: 'PREPARE_SIGNED_HOME_STAGING',
    previous: release(legacyRepository, 'a', 11),
    target: release(canonicalRepository, 'b', 21),
    rollbackRunId: '31',
    rollbackWorkflowSha: 'e'.repeat(40),
  };
  const images = Object.fromEntries(
    components.map((c, i) => [
      c,
      artifactIdentity(canonicalRepository).fullStackPrefix +
        c +
        '@sha256:' +
        String(i + 1).repeat(64),
    ]),
  );
  const summary = {
    project,
    sourceSha: request.target.sourceSha,
    images,
    rollback: { runId: '31', runAttempt: 1, workflowSha: request.rollbackWorkflowSha },
  };
  const network = {
    Id: 'f'.repeat(64),
    Name: project + '_default',
    Labels: { 'com.docker.compose.project': project, 'com.docker.compose.network': 'default' },
    Internal: true,
    Driver: 'bridge',
    Scope: 'local',
    Ingress: false,
    EnableIPv6: false,
    IPAM: { Config: [{ Subnet: homeSubnet, Gateway: homeGateway, IPRange: homeDynamicRange }] },
    Options: {},
    Containers: {},
  };
  const containers = services.map((service, i) => ({
    Id: String(i + 1).repeat(64),
    Name: '/' + project + '-' + service + '-1',
    Image: 'sha256:' + String(i + 1).repeat(64),
    Config: {
      Labels: {
        'com.docker.compose.project': project,
        'com.docker.compose.service': service,
        'com.docker.compose.oneoff': 'False',
        'com.docker.compose.config-hash': 'c'.repeat(64),
      },
      Image: dependencies[service]?.image ?? images[service === 'api' ? 'runtime' : service],
      Env: ['SECRET=never-persist'],
    },
    HostConfig: {
      NetworkMode: network.Name,
      Privileged: false,
      RestartPolicy: { Name: 'no' },
      PortBindings: {},
    },
    State: { Status: 'running', Running: true, Health: { Status: 'healthy' } },
    NetworkSettings: {
      Networks: {
        [network.Name]: {
          NetworkID: network.Id,
          ...(Object.hasOwn(homeAppAddresses, service)
            ? {
                IPAMConfig: { IPv4Address: homeAppAddresses[service] },
                IPAddress: homeAppAddresses[service],
              }
            : {}),
        },
      },
    },
  }));
  network.Containers = Object.fromEntries(containers.map((c) => [c.Id, {}]));
  const links = [
    { ifname: 'br-' + network.Id.slice(0, 12), ifindex: 10, linkinfo: { info_kind: 'bridge' } },
  ];
  const volumes = ['avatars', 'staging-db', 'staging-redis'].map((v) => ({
    Name: project + '_' + v,
    Driver: 'local',
    Labels: { 'com.docker.compose.project': project },
    Options: {},
  }));
  const observed = projectRuntime(network, containers, volumes);
  const digest = '1'.repeat(64);
  return { request, summary, network, containers, volumes, observed, digest, links };
}
test('local acceptance binds release, healthy runtime and rule digest without raw secrets or authorization', () => {
  const f = fixture();
  const record = buildLocalAcceptance(
    f.summary,
    f.request,
    f.observed,
    f.digest,
    997,
    new Date('2026-12-02T00:00:00Z'),
  );
  assert.deepEqual(
    validateLocalAcceptance(record, f.request, f.observed, f.digest, 997),
    record.accepted,
  );
  assert.equal(record.schemaVersion, 3);
  assert.throws(() =>
    validateLocalAcceptance({ ...record, schemaVersion: 1 }, f.request, f.observed, f.digest, 997),
  );
  assert.equal(record.bootAuthorized, false);
  assert.equal(record.ingressEnabled, false);
  assert.ok(!JSON.stringify(record).includes('never-persist'));
  assert.equal(Object.keys(record.accepted.containers).length, 8);
});
test('rejects missing, foreign, unhealthy or changed runtime and mismatched release or firewall', () => {
  for (const mutate of [
    (f) => {
      f.containers.pop();
    },
    (f) => {
      f.containers[0].Config.Labels['com.docker.compose.project'] = 'dev';
    },
    (f) => {
      f.containers[0].State.Health.Status = 'unhealthy';
    },
    (f) => {
      f.network.Internal = false;
    },
    (f) => {
      f.volumes.pop();
    },
    (f) => {
      f.volumes[0].Options.device = '/dev/foreign';
    },
    (f) => {
      f.summary.rollback.runId = '32';
    },
    (f) => {
      f.summary.sourceSha = 'd'.repeat(40);
    },
  ]) {
    const f = fixture();
    mutate(f);
    assert.throws(() =>
      buildLocalAcceptance(
        f.summary,
        f.request,
        projectRuntime(f.network, f.containers, f.volumes),
        f.digest,
        997,
      ),
    );
  }
  const f = fixture(),
    record = buildLocalAcceptance(f.summary, f.request, f.observed, f.digest, 997);
  assert.throws(() => validateLocalAcceptance(record, f.request, f.observed, '2'.repeat(64), 997));
  const other = structuredClone(f.observed);
  other.containers.api.id = 'e'.repeat(64);
  assert.throws(() => validateLocalAcceptance(record, f.request, other, f.digest, 997));
  assert.throws(() =>
    validateLocalAcceptance(
      { ...record, bootAuthorized: true },
      f.request,
      f.observed,
      f.digest,
      997,
    ),
  );
  assert.throws(() =>
    validateLocalAcceptance(
      { ...record, ingressEnabled: true },
      f.request,
      f.observed,
      f.digest,
      997,
    ),
  );
});
test('running check rejects network and port drift not represented by Compose labels', () => {
  const f = fixture();
  const record = buildLocalAcceptance(f.summary, f.request, f.observed, f.digest, 997);
  const check = (v) =>
    validateRunningAcceptance(record, v.network, v.containers, v.volumes, v.links, v.digest, 997);
  assert.deepEqual(check(f), record.accepted);
  for (const mutate of [
    (v) => {
      v.containers[3].NetworkSettings.Networks.foreign = { NetworkID: 'e'.repeat(64) };
    },
    (v) => {
      v.network.Containers['e'.repeat(64)] = {};
    },
    (v) => {
      delete v.network.Containers[v.containers[0].Id];
    },
    (v) => {
      v.containers[3].HostConfig.PortBindings = {
        '3000/tcp': [{ HostIp: '127.0.0.1', HostPort: '3001' }],
      };
    },
    (v) => {
      v.network.EnableIPv6 = true;
    },
    (v) => {
      v.links[0].linkinfo.info_kind = 'dummy';
    },
  ]) {
    const changed = structuredClone(f);
    mutate(changed);
    assert.throws(() => check(changed));
  }
});
test('exclusive durable publication preserves first record and does not leave temporary files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'home-acceptance-test-'));
  try {
    const path = join(dir, 'local-acceptance.json');
    writeLocalAcceptance(path, { first: true });
    assert.equal(lstatSync(path).mode & 0o7777, 0o600);
    assert.equal(lstatSync(path).nlink, 1);
    assert.throws(() => writeLocalAcceptance(path, { first: false }));
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { first: true });
    assert.deepEqual(readdirSync(dir), ['local-acceptance.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('stateless firewall digest ignores metainfo and detects rule drift', () => {
  const rows = [
    { table: { name: 'ovranto_staging_home', family: 'inet', handle: 1 } },
    ...Array.from({ length: 10 }, (_, i) => ({ rule: { handle: i + 2, expr: [{ fixture: i }] } })),
  ];
  const first = firewallDigest(
    JSON.stringify({ nftables: [{ metainfo: { version: 'a' } }, ...rows] }),
  );
  const other = structuredClone(rows);
  for (const row of other) Object.values(row)[0].handle += 100;
  assert.equal(
    first,
    firewallDigest(JSON.stringify({ nftables: [{ metainfo: { version: 'b' } }, ...other] })),
  );
  rows[1].rule.expr[0].fixture = 99;
  assert.notEqual(first, firewallDigest(JSON.stringify({ nftables: rows })));
  assert.throws(() => firewallDigest(JSON.stringify({ nftables: rows.slice(1) })));
});
test('read-only candidate unit has no enablement, boot mutation, or migration command', () => {
  const unit = readFileSync(
    new URL('../infra/services/ovranto-staging-home-check.service', import.meta.url),
    'utf8',
  );
  assert.match(unit, /^Requisite=docker.service$/m);
  assert.match(unit, /^ExecStart=.*staging-home-acceptance.mjs check-running$/m);
  assert.match(unit, /^AssertPathExists=\/etc\/ovranto\/staging-home\/local-acceptance.json$/m);
  assert.doesNotMatch(unit, /^\[Install\]|^ExecStartPre=|^ExecStop=|^ExecReload=|^Restart=/m);
});

test('resume inventory accepts the exact stopped runtime but rejects actual IP, port, UID or membership drift', () => {
  const f = fixture();
  const record = buildLocalAcceptance(f.summary, f.request, f.observed, f.digest, 997);
  for (const c of f.containers) {
    c.State = { Status: 'exited', Running: false };
    c.NetworkSettings.Networks[f.network.Name].IPAddress = '';
  }
  f.network.Containers = {};
  const commands = {
    network: () => f.network,
    containers: () => f.containers,
    volumes: () => f.volumes,
    links: () => f.links,
    caddyUid: () => 997,
  };
  assert.ok(
    Object.values(inspectResumeRuntime(record, commands).observed.containers).every(
      (c) => !c.running,
    ),
  );
  assert.throws(() => inspectResumeRuntime(record, { ...commands, caddyUid: () => 998 }));
  assert.throws(() => inspectResumeRuntime({ ...record, schemaVersion: 2 }, commands));
  const api = f.containers[3];
  const endpoint = api.NetworkSettings.Networks[f.network.Name];
  endpoint.IPAMConfig.IPv4Address = '172.30.240.99';
  assert.throws(() => inspectResumeRuntime(record, commands));
  endpoint.IPAMConfig.IPv4Address = homeAppAddresses.api;
  api.HostConfig.PortBindings = { '3000/tcp': [{ HostIp: '127.0.0.1', HostPort: '3001' }] };
  assert.throws(() => inspectResumeRuntime(record, commands));
  api.HostConfig.PortBindings = {};
  f.network.Containers['d'.repeat(64)] = {};
  assert.throws(() => inspectResumeRuntime(record, commands));
});

test('VM lab receipt and action approval bind the whole wrapper, KVM identity and current boot', () => {
  const f = fixture();
  const record = buildLocalAcceptance(f.summary, f.request, f.observed, f.digest, 997);
  const lab = {
    profile: 'INF09c-bounded-vm',
    lab: {
      uuid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      bootId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      diskCapacityBytes: 50 * 1024 ** 3,
      syntheticOnly: true,
    },
    receipt: record,
    homeLifecycleAuthorized: false,
    ingressAuthorized: false,
  };
  const identity = {
    uuid: lab.lab.uuid,
    bootId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    diskCapacityBytes: lab.lab.diskCapacityBytes,
    virtualization: 'kvm',
  };
  const now = Date.parse('2026-12-06T14:00:00Z');
  const approval = {
    schemaVersion: 1,
    project,
    confirmation: 'OPERATE_ACCEPTED_VM_LAB_ONLY',
    action: 'prepare-boot',
    receiptSha256: vmLabReceiptDigest(lab),
    uuid: identity.uuid,
    bootId: identity.bootId,
    approvalId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 1000).toISOString(),
  };
  assert.equal(validateVmLabReceipt(lab, identity), record);
  const edgeApproval = {
    schemaVersion: 1,
    project,
    confirmation: 'START_VM_LAB_PRIVATE_EDGE_ONLY',
    receiptSha256: vmLabReceiptDigest(lab),
    configSha256: 'a'.repeat(64),
    uuid: identity.uuid,
    bootId: identity.bootId,
    approvalId: approval.approvalId,
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 1000).toISOString(),
  };
  validateVmLabEdgeApproval(edgeApproval, lab, identity, edgeApproval.configSha256, now);
  for (const bad of [
    { ...edgeApproval, confirmation: 'OPERATE_ACCEPTED_VM_LAB_ONLY' },
    { ...edgeApproval, receiptSha256: '0'.repeat(64) },
    { ...edgeApproval, configSha256: 'b'.repeat(64) },
    { ...edgeApproval, bootId: lab.lab.bootId },
    { ...edgeApproval, approvalId: '../invalid' },
    { ...edgeApproval, expiresAt: new Date(now).toISOString() },
    { ...edgeApproval, expiresAt: new Date(now + 3600000).toISOString() },
    { ...edgeApproval, ingressAuthorized: true },
  ])
    assert.throws(() =>
      validateVmLabEdgeApproval(bad, lab, identity, edgeApproval.configSha256, now),
    );
  assert.throws(() =>
    validateVmLabEdgeApproval(
      edgeApproval,
      { ...lab, ingressAuthorized: true },
      identity,
      edgeApproval.configSha256,
      now,
    ),
  );

  validateVmLabLifecycleApproval(approval, lab, identity, 'prepare-boot', now);
  for (const action of ['resume', 'maintenance']) {
    validateVmLabLifecycleApproval({ ...approval, action }, lab, identity, action, now);
    assert.throws(() => validateVmLabLifecycleApproval(approval, lab, identity, action, now));
  }
  for (const bad of [
    { ...approval, confirmation: 'RESUME_ACCEPTED_LOCAL_STAGING' },
    { ...approval, receiptSha256: '0'.repeat(64) },
    { ...approval, bootId: lab.lab.bootId },
    { ...approval, approvalId: '../../wrong' },
    { ...approval, expiresAt: new Date(now).toISOString() },
    { ...approval, expiresAt: new Date(now + 3_600_000).toISOString() },
    { ...approval, autoBoot: true },
  ])
    assert.throws(() => validateVmLabLifecycleApproval(bad, lab, identity, 'prepare-boot', now));
  for (const bad of [
    { ...identity, uuid: identity.bootId },
    { ...identity, virtualization: 'none' },
    { ...identity, diskCapacityBytes: 1 },
  ])
    assert.throws(() => validateVmLabReceipt(lab, bad));
  for (const bad of [
    record,
    { ...lab, homeLifecycleAuthorized: true },
    { ...lab, ingressAuthorized: true },
    { ...lab, lab: { ...lab.lab, syntheticOnly: false } },
    { ...lab, receipt: { ...record, bootAuthorized: true } },
  ])
    assert.throws(() => validateVmLabReceipt(bad, identity));
  const preparation = vmLabFirewallPreparation(lab, identity, now);
  validateVmLabFirewallPreparation(preparation, lab, identity, now);
  for (const bad of [
    { ...preparation, bootAuthorized: true },
    { ...preparation, firewallSha256: '0'.repeat(64) },
    { ...preparation, receiptSha256: '0'.repeat(64) },
    { ...preparation, preparedAt: new Date(now + 1).toISOString() },
  ])
    assert.throws(() => validateVmLabFirewallPreparation(bad, lab, identity, now));
  assert.throws(() =>
    validateVmLabFirewallPreparation(
      preparation,
      lab,
      { ...identity, bootId: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' },
      now,
    ),
  );
  const sameBoot = { ...identity, bootId: lab.lab.bootId };
  assert.throws(() =>
    validateVmLabLifecycleApproval(
      { ...approval, bootId: sameBoot.bootId },
      lab,
      sameBoot,
      'prepare-boot',
      now,
    ),
  );
});

test('VPS acceptance is wrapped and published exclusively outside home and lab receipt paths', () => {
  const f = fixture();
  const record = buildLocalAcceptance(f.summary, f.request, f.observed, f.digest, 997);
  const binding = {
    machineIdSha256: 'a'.repeat(64),
    bootId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    syntheticOnly: true,
  };
  const publication = acceptancePublication(record, { vps: binding });
  assert.equal(publication.destination, '/etc/ovranto/staging-home/vps-acceptance.json');
  assert.deepEqual(publication.record, {
    profile: 'vps',
    binding,
    receipt: record,
    homeLifecycleAuthorized: false,
    ingressAuthorized: false,
  });
  assert.equal(
    acceptancePublication(record).destination,
    '/etc/ovranto/staging-home/local-acceptance.json',
  );
  assert.equal(
    acceptancePublication(record, { lab: {} }).destination,
    '/etc/ovranto/staging-home/vm-lab-acceptance.json',
  );
  assert.throws(() => acceptancePublication(record, { lab: {}, vps: binding }));
});

function vpsBootFixture() {
  const f = fixture();
  const now = Date.parse('2026-12-12T12:00:00Z');
  const rules = JSON.stringify({
    nftables: [
      { table: { family: 'inet', name: 'ovranto_staging_home' } },
      ...Array.from({ length: 10 }, (_, i) => ({
        rule: { family: 'inet', table: 'ovranto_staging_home', expr: [{ fixture: i }] },
      })),
    ],
  });
  const record = buildLocalAcceptance(
    f.summary,
    f.request,
    f.observed,
    firewallDigest(rules),
    997,
    new Date(now - 2000),
  );
  const binding = {
    machineIdSha256: 'a'.repeat(64),
    bootId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    syntheticOnly: true,
  };
  const vps = acceptancePublication(record, { vps: binding }).record;
  const identity = {
    machineIdSha256: binding.machineIdSha256,
    bootId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
  };
  const approval = {
    schemaVersion: 1,
    project,
    confirmation: 'RESUME_ACCEPTED_VPS_ON_BOOT_ONLY',
    receiptSha256: vpsReceiptDigest(vps),
    machineIdSha256: identity.machineIdSha256,
    approvalId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 1000).toISOString(),
  };
  const events = [];
  let present = false;
  const commands = {
    listTables: () => (present ? [{ family: 'inet', name: 'ovranto_staging_home' }] : []),
    caddyUid: () => 997,
    checkRules: (value) => {
      assert.match(value, /create table inet ovranto_staging_home/);
      events.push('check');
    },
    applyRules: () => {
      events.push('apply');
      present = true;
    },
    readRules: () => rules,
  };
  const offline = () => events.push('offline');
  const prepare = () =>
    prepareVpsBootFirewall(vps, approval, identity, commands, offline, () => now);
  return { vps, identity, approval, now, rules, commands, events, prepare };
}

test('VPS boot policy binds the exact receipt and machine, allows a new boot only with fresh firewall evidence', () => {
  const f = vpsBootFixture();
  assert.equal(validateVpsReceipt(f.vps, f.identity), f.vps.receipt);
  validateVpsBootApproval(f.approval, f.vps, f.identity, f.now);
  const prepared = f.prepare();
  assert.ok(f.events.indexOf('check') < f.events.indexOf('apply'));
  assert.equal(prepared.dockerStarted, false);
  assert.equal(prepared.ingressAuthorized, false);
  assert.equal(
    validateVpsBootPreparation(prepared, f.vps, f.approval, f.identity, f.rules, f.now),
    f.vps.receipt,
  );
  f.prepare();
  assert.equal(f.events.filter((e) => e === 'apply').length, 1);
  assert.throws(() =>
    validateVpsBootPreparation(
      prepared,
      f.vps,
      f.approval,
      {
        ...f.identity,
        bootId: f.vps.binding.bootId,
      },
      f.rules,
      f.now,
    ),
  );
  assert.throws(() =>
    validateVpsBootPreparation(
      prepared,
      f.vps,
      f.approval,
      f.identity,
      f.rules.replace('fixture":0', 'fixture":99'),
      f.now,
    ),
  );
  assert.throws(() =>
    validateVpsBootPreparation(
      prepared,
      f.vps,
      {
        ...f.approval,
        approvalId: f.identity.bootId,
      },
      f.identity,
      f.rules,
      f.now,
    ),
  );
});

test('VPS boot policy refuses stale, foreign or broadened approval and refuses firewall preparation while online', () => {
  const f = vpsBootFixture();
  for (const approval of [
    { ...f.approval, confirmation: 'INSTALL_SIGNED_VPS_STAGING_ONLY' },
    { ...f.approval, receiptSha256: 'b'.repeat(64) },
    { ...f.approval, machineIdSha256: 'b'.repeat(64) },
    { ...f.approval, expiresAt: new Date(f.now).toISOString() },
    { ...f.approval, expiresAt: new Date(f.now + 31 * 86_400_000).toISOString() },
    { ...f.approval, ingressAuthorized: true },
  ])
    assert.throws(() => validateVpsBootApproval(approval, f.vps, f.identity, f.now));
  assert.throws(() => validateVpsReceipt({ ...f.vps, homeLifecycleAuthorized: true }, f.identity));
  assert.throws(() =>
    validateVpsReceipt(f.vps, { ...f.identity, machineIdSha256: 'b'.repeat(64) }),
  );
  assert.throws(() =>
    prepareVpsBootFirewall(
      f.vps,
      f.approval,
      f.identity,
      f.commands,
      () => {
        throw new Error('Docker socket active');
      },
      () => f.now,
    ),
  );
  assert.deepEqual(f.events, []);
  f.commands.caddyUid = () => 998;
  assert.throws(f.prepare);
  assert.ok(!f.events.includes('apply'));
});

function vpsRecoveryFixture() {
  const f = vpsBootFixture();
  f.vps.receipt.acceptedAt = new Date(f.now - 7_200_000).toISOString();
  const hash = (bytes) => recoveryHash('sha256').update(bytes).digest('hex');
  const iso = (offset) => new Date(f.now + offset).toISOString();
  const reports = Object.fromEntries(
    ['postgres', 'redis', 'media', 'privateInputs'].map((name) => [
      name,
      Buffer.from('synthetic redacted ' + name),
    ]),
  );
  const review = {
    schemaVersion: 1,
    project: 'ovranto-staging-home',
    release: f.vps.receipt.request,
    reviewedAt: iso(-1000),
    drillStartedAt: iso(-3600000),
    drillCompletedAt: iso(-2000),
    recoveryPointAt: iso(-3900000),
    review: 'OWNER_REVIEWED_INDEPENDENT_RESTORE',
    artifacts: Object.fromEntries(
      ['postgres', 'redis', 'media'].map((name) => [
        name,
        {
          sha256: hash(reports[name]),
          storage: 'INDEPENDENT_ENCRYPTED_OFF_HOST',
          result: 'ISOLATED_RESTORE_REVIEWED_PASS',
        },
      ]),
    ),
  };
  const evidence = {
    schemaVersion: 1,
    profile: 'vps',
    receiptSha256: vpsReceiptDigest(f.vps),
    reviewSha256: hash(JSON.stringify(review)),
    sourceMachineIdSha256: f.identity.machineIdSha256,
    restoreMachineIdSha256: 'e'.repeat(64),
    repositoryIdSha256: 'f'.repeat(64),
    storage: 'INDEPENDENT_ENCRYPTED_OFF_HOST',
    recoveryPointAt: review.recoveryPointAt,
    snapshots: Object.fromEntries(
      Object.entries({
        postgres: 'DATABASE_AND_MIGRATIONS_VERIFIED',
        redis: 'AOF_TTL_AND_SECURITY_STATE_VERIFIED',
        media: 'REFERENCES_HASHES_AND_TOMBSTONES_VERIFIED',
      }).map(([name, result]) => [
        name,
        {
          snapshotIdSha256: hash(name),
          pointAt: review.recoveryPointAt,
          verifiedAt: iso(-3000),
          result,
        },
      ]),
    ),
    consistency: 'QUIESCED_WRITERS_REVIEWED',
    privateInputs: {
      reportSha256: hash(reports.privateInputs),
      result: 'SEPARATE_KEY_AND_PRIVATE_INPUT_RECOVERY_REVIEWED',
      storage: 'INDEPENDENT_ENCRYPTED_OFF_HOST',
    },
    review: 'OWNER_REVIEWED_INDEPENDENT_RESTORE',
  };
  return {
    ...f,
    evidence,
    review,
    reports,
    run: () => validateVpsRecoveryEvidence(evidence, f.vps, f.identity, review, reports, f.now),
  };
}

test('VPS recovery evidence binds the accepted release, independent target and all four recovery reports without granting deployment', () => {
  const f = vpsRecoveryFixture();
  assert.deepEqual(f.run(), {
    profile: 'vps',
    reviewedAt: f.review.reviewedAt,
    recoveryPointAt: f.review.recoveryPointAt,
    operatorReviewed: true,
    automatedRestoreProven: false,
    deploymentAuthorized: false,
    ingressAuthorized: false,
  });
});

test('VPS recovery evidence rejects local-only or inconsistent restore and altered evidence', () => {
  for (const mutate of [
    (f) => {
      f.evidence.restoreMachineIdSha256 = f.identity.machineIdSha256;
    },
    (f) => {
      f.evidence.storage = 'LOCAL_SAME_DISK';
    },
    (f) => {
      f.evidence.receiptSha256 = '0'.repeat(64);
    },
    (f) => {
      f.evidence.reviewSha256 = '0'.repeat(64);
    },
    (f) => {
      f.evidence.consistency = 'CONCURRENT_WRITERS';
    },
    (f) => {
      f.evidence.snapshots.redis.result = 'PING_ONLY';
    },
    (f) => {
      f.evidence.snapshots.media.pointAt = f.review.drillStartedAt;
    },
    (f) => {
      f.evidence.snapshots.postgres.verifiedAt = f.review.recoveryPointAt;
    },
    (f) => {
      delete f.reports.privateInputs;
    },
    (f) => {
      f.reports.privateInputs = Buffer.from('tampered');
    },
    (f) => {
      f.reports.postgres = Buffer.from('tampered');
    },
    (f) => {
      f.evidence.privateInputs.storage = 'LOCAL_SAME_DISK';
    },
    (f) => {
      f.review.drillCompletedAt = '2026-11-01T00:00:00.000Z';
    },
    (f) => {
      f.evidence.ingressAuthorized = true;
    },
  ]) {
    const f = vpsRecoveryFixture();
    mutate(f);
    assert.throws(f.run);
  }
});

test('VPS post-acceptance recovery evidence refuses a point older than the accepted installation even with matching receipt digest', () => {
  const f = vpsRecoveryFixture();
  f.vps.receipt.acceptedAt = f.review.drillStartedAt;
  f.evidence.receiptSha256 = vpsReceiptDigest(f.vps);
  assert.throws(f.run);
});

function vpsGateFixture() {
  const f = vpsRecoveryFixture();
  const root = '/etc/ovranto/staging-home';
  const directory = root + '/vps-recovery-review';
  const bytes = {
    'review.json': Buffer.from(JSON.stringify(f.review)),
    'evidence.json': Buffer.from(JSON.stringify(f.evidence)),
    ...Object.fromEntries(
      Object.entries(f.reports).map(([name, value]) => [name + '.report', value]),
    ),
  };
  const calls = [];
  const adapters = {
    privateDirectory: root,
    guard: () => calls.push('guard'),
    verifyPath: (path, kind) => {
      assert.ok(kind === 'directory' ? path === directory : path.startsWith(directory + '/'));
      calls.push(kind + ':' + path);
    },
    inspect: () => ({ mode: 0o700 }),
    list: () => Object.keys(bytes),
    read: (path, limit) => {
      const name = path.slice(directory.length + 1);
      assert.equal(limit, name.endsWith('.json') ? 32768 : 4 * 1024 * 1024);
      calls.push('read:' + name);
      return bytes[name];
    },
    clock: () => f.now,
  };
  return {
    ...f,
    bytes,
    calls,
    adapters,
    check: () => verifyVpsRecoveryReview(f.vps, f.identity, adapters),
  };
}

test('VPS privileged recovery gate consumes only the six fixed private evidence files', () => {
  const f = vpsGateFixture();
  assert.deepEqual(f.check(), f.run());
  assert.deepEqual(
    f.calls.filter((c) => c.startsWith('read:')),
    [
      'read:evidence.json',
      'read:review.json',
      'read:postgres.report',
      'read:redis.report',
      'read:media.report',
      'read:privateInputs.report',
    ],
  );
  assert.equal(f.calls.at(-1), 'guard');
});

test('VPS privileged recovery gate rejects untrusted paths, revoked guard, missing and altered reports with fixed error', () => {
  for (const mutate of [
    (f) => {
      f.adapters.privateDirectory = '/tmp/recovery';
    },
    (f) => {
      f.adapters.guard = () => {
        throw new Error('revoked approval');
      };
    },
    (f) => {
      f.adapters.inspect = () => ({ mode: 0o755 });
    },
    (f) => {
      f.adapters.verifyPath = () => {
        throw new Error('unsafe owner');
      };
    },
    (f) => {
      delete f.bytes['privateInputs.report'];
    },
    (f) => {
      f.bytes['extra.report'] = Buffer.from('extra');
    },
    (f) => {
      f.bytes['redis.report'] = Buffer.from('tampered');
    },
    (f) => {
      f.bytes['evidence.json'] = Buffer.from('invalid JSON');
    },
    (f) => {
      f.adapters.clock = () => f.now + 8 * 86400000;
    },
    (f) => {
      let reads = 0;
      const original = f.adapters.guard;
      f.adapters.guard = () => {
        if (++reads > 3) throw new Error('revoked during read');
        original();
      };
    },
  ]) {
    const f = vpsGateFixture();
    mutate(f);
    assert.throws(f.check, {
      message: 'VPS post-acceptance recovery review rejected; operation blocked',
    });
  }
  const f = vpsGateFixture();
  f.adapters.guard = () => {
    throw new Error('not approved');
  };
  assert.throws(f.check);
  assert.deepEqual(f.calls, []);
});

function vpsEdgeFixture() {
  const f = vpsRecoveryFixture();
  const hash = (value) => recoveryHash('sha256').update(JSON.stringify(value)).digest('hex');
  const iso = (offset) => new Date(f.now + offset).toISOString();
  const hosts = Object.keys(homeRoutes);
  const uuid = (i) => '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
  const review = {
    accountId: 'a'.repeat(32),
    tunnelId: uuid(99),
    teamName: 'fixture',
    audiences: Object.fromEntries(hosts.map((host, i) => [host, String(i + 1).repeat(64)])),
    allowedEmails: Object.fromEntries(hosts.map((host) => [host, ['owner@example.test']])),
  };
  f.approval.receiptSha256 = vpsReceiptDigest(f.vps);
  f.approval.issuedAt = iso(-10000);
  f.approval.expiresAt = iso(2 * 86400000);
  const context = {
    receiptSha256: vpsReceiptDigest(f.vps),
    bootApprovalSha256: hash(f.approval),
    machineIdSha256: f.identity.machineIdSha256,
    bootId: f.identity.bootId,
    reviewSha256: hash(review),
    firewallSha256: f.vps.receipt.firewallSha256,
    configurationVersion: 1,
    edgeInvocation: 'a'.repeat(32),
    directory: { dev: '1', ino: '2' },
    socket: { dev: '1', ino: '3' },
    caddyUid: 997,
    connectorUid: 998,
    ...Object.fromEntries(
      [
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
      ].map((name) => [name, hash(name)]),
    ),
  };
  const approval = {
    schemaVersion: 1,
    project: 'ovranto-staging-home',
    profile: 'vps',
    confirmation: 'START_OWNER_ONLY_SYNTHETIC_VPS_TUNNEL',
    approvalId: uuid(42),
    issuedAt: iso(-1000),
    launchUntil: iso(1000),
    leaseUntil: iso(3600000),
    ownerOnly: true,
    syntheticOnly: true,
    productionAuthorized: false,
    context: structuredClone(context),
  };
  const tunnel = {
    account_id: review.accountId,
    tunnel_id: review.tunnelId,
    source: 'cloudflare',
    version: 1,
    config: homeTunnelCandidate(review),
  };
  const apps = hosts.map((host, i) => ({
    id: uuid(i + 1),
    type: 'self_hosted',
    domain: host,
    aud: review.audiences[host],
  }));
  const policies = [
    {
      id: uuid(100),
      decision: 'allow',
      include: [{ email: { email: 'owner@example.test' } }],
      exclude: [],
      require: [],
    },
  ];
  const page = (rows) => ({
    result: rows,
    result_info: { page: 1, count: rows.length, total_count: rows.length, total_pages: 1 },
  });
  const events = [];
  const inventory = {
    accountId: review.accountId,
    tunnelId: review.tunnelId,
    complete: true,
    activeConnectorIds: [],
  };
  const inputs = {
    approval,
    context,
    vps: f.vps,
    identity: f.identity,
    bootApproval: f.approval,
    review,
    recovery: { evidence: f.evidence, review: f.review, reports: f.reports },
    phase: 'launch',
  };
  const adapters = {
    clock: () => f.now,
    get: async (path) => {
      events.push('GET');
      if (path.endsWith('/configurations')) return { result: tunnel };
      if (path.includes('/policies?')) return page(policies);
      if (path.includes('/access/apps?')) return page(apps);
      assert.fail('unexpected request');
    },
    observeReplicas: async (account, tunnelId) => {
      assert.equal(account, review.accountId);
      assert.equal(tunnelId, review.tunnelId);
      events.push('replicas');
      return structuredClone(inventory);
    },
  };
  return {
    f,
    inputs,
    adapters,
    events,
    inventory,
    tunnel,
    policies,
    run: () => auditVpsConnectorAdmission(inputs, adapters),
  };
}

test('VPS connector admission validates five Access routes and absent replicas without activation', async () => {
  const f = vpsEdgeFixture();
  assert.deepEqual(await f.run(), {
    profile: 'vps',
    phase: 'launch',
    checkedHosts: 5,
    configurationVersion: 1,
    ownerOnly: true,
    deploymentAuthorized: false,
    activationAuthorized: false,
  });
  assert.equal(f.events[0], 'replicas');
  assert.equal(f.events.at(-1), 'replicas');
  assert.equal(f.events.filter((x) => x === 'GET').length, 7);
  f.inputs.phase = 'monitor';
  f.inputs.connectorId = '00000000-0000-4000-8000-000000000055';
  f.inventory.activeConnectorIds = [f.inputs.connectorId];
  assert.equal((await f.run()).phase, 'monitor');
  f.inventory.activeConnectorIds.push('00000000-0000-4000-8000-000000000056');
  await assert.rejects(f.run());
});

test('VPS connector lease refuses wrong profile, local drift, expired recovery and concurrent tunnel use', async () => {
  for (const mutate of [
    (f) => {
      f.inputs.approval.profile = 'vm-lab';
    },
    (f) => {
      f.inputs.approval.ownerOnly = false;
    },
    (f) => {
      f.inputs.approval.launchUntil = new Date(f.f.now).toISOString();
    },
    (f) => {
      f.inputs.approval.leaseUntil = new Date(f.f.now + 86400001).toISOString();
    },
    (f) => {
      f.inputs.context.caSha256 = 'b'.repeat(64);
    },
    (f) => {
      f.inputs.identity.bootId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    },
    (f) => {
      f.inputs.context.connectorUid = 997;
    },
    (f) => {
      f.inputs.review.allowedEmails[Object.keys(homeRoutes)[0]].push('other@example.test');
    },
    (f) => {
      f.inputs.recovery.reports.redis = Buffer.from('changed');
    },
    (f) => {
      f.inventory.complete = false;
    },
    (f) => {
      f.inventory.activeConnectorIds = ['00000000-0000-4000-8000-000000000055'];
    },
    (f) => {
      f.tunnel.version = 2;
    },
    (f) => {
      f.policies[0].decision = 'bypass';
    },
    (f) => {
      f.tunnel.config.ingress[0].originRequest.noTLSVerify = true;
    },
  ]) {
    const f = vpsEdgeFixture();
    mutate(f);
    await assert.rejects(f.run());
  }
  const g = vpsEdgeFixture();
  let count = 0;
  const original = g.adapters.observeReplicas;
  g.adapters.observeReplicas = async (...args) => {
    const result = await original(...args);
    if (++count === 2) result.activeConnectorIds = ['00000000-0000-4000-8000-000000000055'];
    return result;
  };
  await assert.rejects(g.run());
});

test('VPS monitor lease may outlive launch window but not boot approval or lease expiry', () => {
  const f = vpsEdgeFixture();
  const { approval, context, vps, identity, bootApproval, review } = f.inputs;
  validateVpsEdgeContext(context, vps, identity, bootApproval, review, f.f.now);
  validateVpsConnectorLease(approval, context, bootApproval, 'monitor', f.f.now + 2000);
  assert.throws(() =>
    validateVpsConnectorLease(approval, context, bootApproval, 'launch', f.f.now + 2000),
  );
  assert.throws(() =>
    validateVpsConnectorLease(approval, context, bootApproval, 'monitor', f.f.now + 3600000),
  );
  const shortened = { ...bootApproval, expiresAt: new Date(f.f.now + 2000).toISOString() };
  assert.throws(() => validateVpsConnectorLease(approval, context, shortened, 'monitor', f.f.now));
});

function vpsOriginFixture() {
  const f = vpsEdgeFixture();
  const { vps, identity, bootApproval } = f.inputs;
  const observed = {
    configSha256: 'a'.repeat(64),
    unitSha256: 'b'.repeat(64),
    binarySha256: 'c'.repeat(64),
    caddyUid: 997,
  };
  const approval = {
    schemaVersion: 1,
    project: 'ovranto-staging-home',
    profile: 'vps',
    confirmation: 'START_VPS_PRIVATE_ORIGIN_ONLY',
    approvalId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    issuedAt: new Date(f.f.now - 1000).toISOString(),
    expiresAt: new Date(f.f.now + 1000).toISOString(),
    receiptSha256: vpsReceiptDigest(vps),
    bootApprovalSha256: recoveryHash('sha256').update(JSON.stringify(bootApproval)).digest('hex'),
    machineIdSha256: identity.machineIdSha256,
    bootId: identity.bootId,
    observed: structuredClone(observed),
    runtimeMaxSeconds: originRuntimeSeconds,
    ingressAuthorized: false,
  };
  return {
    approval,
    vps,
    identity,
    bootApproval,
    observed,
    now: f.f.now,
    run: () => validateVpsOriginApproval(approval, vps, identity, bootApproval, observed, f.f.now),
  };
}

test('VPS private origin approval binds exact runtime, current boot and reviewed unit/config/binary without ingress authority', () => {
  const f = vpsOriginFixture();
  assert.equal(f.run(), f.vps.receipt);
});

test('VPS private origin approval refuses expired, foreign, broadened or drifted launch context', () => {
  for (const mutate of [
    (f) => {
      f.approval.profile = 'vm-lab';
    },
    (f) => {
      f.approval.confirmation = 'START_OWNER_ONLY_SYNTHETIC_VPS_TUNNEL';
    },
    (f) => {
      f.approval.ingressAuthorized = true;
    },
    (f) => {
      f.approval.receiptSha256 = '0'.repeat(64);
    },
    (f) => {
      f.approval.bootApprovalSha256 = '0'.repeat(64);
    },
    (f) => {
      f.identity.bootId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    },
    (f) => {
      f.observed.caddyUid = 998;
    },
    (f) => {
      f.observed.configSha256 = 'd'.repeat(64);
    },
    (f) => {
      f.observed.unitSha256 = 'd'.repeat(64);
    },
    (f) => {
      f.observed.binarySha256 = 'd'.repeat(64);
    },
    (f) => {
      f.approval.expiresAt = new Date(f.now).toISOString();
    },
    (f) => {
      f.approval.expiresAt = new Date(f.now + 300001).toISOString();
    },
    (f) => {
      f.approval.runtimeMaxSeconds = 86400;
    },
  ]) {
    const f = vpsOriginFixture();
    mutate(f);
    assert.throws(f.run);
  }
  const f = vpsOriginFixture();
  f.bootApproval.expiresAt = new Date(f.now + 10000).toISOString();
  f.approval.bootApprovalSha256 = recoveryHash('sha256')
    .update(JSON.stringify(f.bootApproval))
    .digest('hex');
  assert.throws(f.run);
});

function guardianFixture() {
  const f = vpsEdgeFixture();
  const events = [];
  const connectorId = '00000000-0000-4000-8000-000000000055';
  let elapsed = 0;
  let stopped = false;
  let running = false;
  let owned = false;
  const state = { approvalId: f.inputs.approval.approvalId };
  const mark = (name) => async (record) => {
    assert.equal(record, state);
    assert.equal(owned, true);
    events.push(name);
  };
  const adapters = {
    ...f.adapters,
    collectAdmission: async (phase, id) => {
      events.push('collect:' + phase);
      return { ...f.inputs, phase, connectorId: id };
    },
    assertLocal: async () => {
      events.push('local');
    },
    consumeAndRecord: async (approval, context) => {
      assert.deepEqual(approval, f.inputs.approval);
      assert.deepEqual(context, f.inputs.context);
      assert.equal(owned, false);
      owned = true;
      events.push('consume');
      return state;
    },
    checkPortPolicy: mark('check-firewall'),
    applyPortPolicy: mark('apply-firewall'),
    verifyPortPolicy: mark('verify-firewall'),
    grantDirectory: mark('grant-directory'),
    grantSocket: mark('grant-socket'),
    verifyResources: mark('resources'),
    startWorker: async (record) => {
      await mark('start')(record);
      running = true;
      f.inventory.activeConnectorIds = [connectorId];
    },
    observeWorker: async (record) => {
      await mark('observe')(record);
      assert.equal(running, true);
      return connectorId;
    },
    stopWorker: async (record) => {
      await mark('stop')(record);
      running = false;
      f.inventory.activeConnectorIds = [];
    },
    assertWorkerStopped: async (record) => {
      await mark('stopped')(record);
      assert.equal(running, false);
    },
    revokeSocket: mark('revoke-socket'),
    revokeDirectory: mark('revoke-directory'),
    removePortPolicy: mark('remove-firewall'),
    finalize: mark('finalize'),
    wait: async (ms) => {
      elapsed += ms;
      if (elapsed >= 22000) stopped = true;
    },
    stopRequested: () => stopped,
  };
  return {
    f,
    adapters,
    events,
    run: () =>
      runVpsGuardianSession(adapters, {
        clock: () => f.f.now + elapsed,
        monotonic: () => elapsed,
      }),
  };
}

test('VPS guardian orders approval, firewall, ACL, repeated cloud admission, worker and teardown', async () => {
  const g = guardianFixture();
  assert.deepEqual(await g.run(), {
    reason: 'requested',
    workerStopped: true,
    ingressAuthorized: false,
  });
  const names = g.events.filter((e) => e !== 'local' && e !== 'resources' && e !== 'observe');
  assert.deepEqual(names, [
    'collect:launch',
    'collect:launch',
    'consume',
    'check-firewall',
    'apply-firewall',
    'verify-firewall',
    'grant-directory',
    'grant-socket',
    'collect:launch',
    'start',
    'collect:monitor',
    'collect:monitor',
    'stop',
    'stopped',
    'revoke-socket',
    'revoke-directory',
    'remove-firewall',
    'finalize',
  ]);
});

test('VPS guardian fails closed before mutation on competing replicas or failed approval consumption', async () => {
  for (const mutate of [
    (g) => {
      g.f.inventory.activeConnectorIds = ['00000000-0000-4000-8000-000000000066'];
    },
    (g) => {
      g.adapters.consumeAndRecord = async () => {
        throw new Error('approval already consumed');
      };
    },
  ]) {
    const g = guardianFixture();
    mutate(g);
    await assert.rejects(g.run(), /session rejected/);
    assert.ok(!g.events.includes('apply-firewall'));
    assert.ok(!g.events.includes('start'));
    assert.ok(!g.events.includes('remove-firewall'));
  }
});

test('VPS guardian tears down partial preparation and monitor failures but retains firewall if stop is unproved', async () => {
  for (const name of ['applyPortPolicy', 'grantSocket', 'startWorker', 'observeWorker']) {
    const g = guardianFixture();
    const original = g.adapters[name];
    g.adapters[name] = async (...args) => {
      await original(...args);
      throw new Error('injected failure');
    };
    await assert.rejects(g.run(), /session rejected/);
    assert.deepEqual(g.events.slice(-6), [
      'stop',
      'stopped',
      'revoke-socket',
      'revoke-directory',
      'remove-firewall',
      'finalize',
    ]);
  }
  const g = guardianFixture();
  g.adapters.assertWorkerStopped = async () => {
    throw new Error('worker still running');
  };
  await assert.rejects(g.run(), /cleanup incomplete/);
  assert.ok(!g.events.includes('remove-firewall'));
  assert.ok(!g.events.includes('finalize'));
});

test('VPS guardian rejects a different approval/context during monitoring', async () => {
  const g = guardianFixture();
  const original = g.adapters.collectAdmission;
  g.adapters.collectAdmission = async (phase, id) => {
    const input = await original(phase, id);
    if (phase === 'monitor') return { ...input, approval: { ...input.approval, ownerOnly: false } };
    return input;
  };
  await assert.rejects(g.run(), /session rejected/);
  assert.ok(g.events.includes('stop'));
  assert.ok(g.events.includes('finalize'));
});

test('VPS guardian refuses a worker launch after the launch window closes during final verification', async () => {
  const g = guardianFixture();
  let now = g.f.f.now;
  let calls = 0;
  const original = g.adapters.verifyResources;
  g.adapters.verifyResources = async (state) => {
    await original(state);
    if (++calls === 2) now = Date.parse(g.f.inputs.approval.launchUntil);
  };
  await assert.rejects(
    runVpsGuardianSession(g.adapters, {
      clock: () => now,
      monotonic: () => now - g.f.f.now,
    }),
    /session rejected/,
  );
  assert.ok(!g.events.includes('start'));
  assert.ok(g.events.includes('finalize'));
});

function guardianStateFixture() {
  const f = vpsEdgeFixture();
  const invocation = 'c'.repeat(32);
  const now = f.f.now;
  const deadline = now + 780000;
  const files = new Map([[approvalName, structuredClone(f.inputs.approval)]]);
  const events = [];
  const storage = {
    read(name) {
      assert.ok(files.has(name));
      return structuredClone(files.get(name));
    },
    assertAbsent(name) {
      assert.ok(!files.has(name));
    },
    consume(source, destination) {
      assert.ok(files.has(source) && !files.has(destination));
      files.set(destination, files.get(source));
      files.delete(source);
      events.push('consume');
    },
    publish(name, value) {
      assert.ok(!files.has(name));
      files.set(name, structuredClone(value));
      events.push('publish');
    },
  };
  const run = () => consumeVpsGuardianState(f.inputs, invocation, deadline, storage, () => now);
  return { f, invocation, now, deadline, files, events, storage, run };
}

test('VPS Guardian consumes approval exclusively before publishing durable ownership', () => {
  const g = guardianStateFixture();
  const state = g.run();
  assert.deepEqual(g.events, ['consume', 'publish']);
  assert.ok(!g.files.has(approvalName));
  assert.deepEqual(readVpsGuardianOwnership(g.storage, g.f.inputs.identity), state);
  assert.throws(g.run);
  assert.deepEqual(g.events, ['consume', 'publish']);
});

test('VPS Guardian ownership is historical, bound to exact approval, boot and deadline', () => {
  const g = guardianStateFixture();
  const state = g.run();
  // Cleanup is allowed to identify historical ownership after lease expiry.
  assert.deepEqual(
    validateVpsGuardianOwnership(state, g.f.inputs.approval, g.f.inputs.identity),
    state,
  );
  for (const mutate of [
    (s) => {
      s.approvalSha256 = '0'.repeat(64);
    },
    (s) => {
      s.context.socket.ino = '99';
    },
    (s) => {
      s.bootApproval.expiresAt = new Date(g.now + 10000).toISOString();
    },
    (s) => {
      s.deadlineAt = new Date(g.deadline + 1).toISOString();
    },
    (s) => {
      s.guardianInvocation = '0'.repeat(32);
    },
    (s) => {
      s.profile = 'vm-lab';
    },
  ]) {
    const changed = structuredClone(state);
    mutate(changed);
    assert.throws(() =>
      validateVpsGuardianOwnership(changed, g.f.inputs.approval, g.f.inputs.identity),
    );
  }
  assert.throws(() =>
    readVpsGuardianOwnership(g.storage, {
      ...g.f.inputs.identity,
      bootId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    }),
  );
  assert.throws(() => createVpsGuardianState(g.f.inputs, g.invocation, g.deadline, g.now + 1001));
});

test('VPS Guardian interrupted publication burns approval and never returns ownership', () => {
  const g = guardianStateFixture();
  g.storage.publish = () => {
    throw new Error('disk failure');
  };
  assert.throws(g.run);
  assert.deepEqual(g.events, ['consume']);
  assert.ok(!g.files.has(approvalName));
  assert.ok(!g.files.has(activeName));
  assert.throws(g.run);
  assert.throws(() => readVpsGuardianOwnership(g.storage, g.f.inputs.identity));
});

test('VPS Guardian refuses replaced approval and preexisting consumed marker', () => {
  const g = guardianStateFixture();
  g.files.get(approvalName).ownerOnly = false;
  assert.throws(g.run);
  assert.deepEqual(g.events, []);
  const h = guardianStateFixture();
  h.files.set(
    'vps-connector-consumed-' + h.f.inputs.approval.approvalId + '.json',
    h.f.inputs.approval,
  );
  assert.throws(h.run);
  assert.deepEqual(h.events, []);
});

test('VPS worker handoff binds the consumed approval, state, Guardian and exact worker invocation', () => {
  const g = guardianStateFixture();
  const state = g.run();
  const consumed = g.f.inputs.approval;
  const ready = createVpsWorkerReady(state, consumed, g.now);
  assert.equal(ready.expiresAt, consumed.launchUntil);
  validateVpsWorkerReady(ready, state, consumed, g.now);
  const started = workerStartRecord(ready, state, consumed, 'd'.repeat(32), g.now);
  assert.equal(started.approvalId, state.approvalId);
  assert.equal(started.workerInvocation, 'd'.repeat(32));
  assert.throws(() => workerStartRecord(ready, state, consumed, '0'.repeat(32), g.now));
  assert.throws(() => validateVpsWorkerReady(ready, state, consumed, Date.parse(ready.expiresAt)));
  assert.throws(() =>
    validateVpsWorkerReady(
      { ...ready, guardianInvocation: 'e'.repeat(32) },
      state,
      consumed,
      g.now,
    ),
  );
  assert.throws(() =>
    validateVpsWorkerReady(
      { ...ready, expiresAt: new Date(g.now + 31000).toISOString() },
      state,
      consumed,
      g.now,
    ),
  );
  assert.throws(() =>
    validateVpsWorkerReady(
      ready,
      { ...state, deadlineAt: new Date(g.now + 1000).toISOString() },
      consumed,
      g.now,
    ),
  );
  assert.throws(() =>
    validateVpsWorkerReady(ready, state, { ...consumed, ownerOnly: false }, g.now),
  );
});

test('VPS worker readiness is capped at 30 seconds and never extends the session deadline', () => {
  const g = guardianStateFixture();
  const input = g.f.inputs;
  input.approval.launchUntil = new Date(g.now + 120000).toISOString();
  const state = createVpsGuardianState(input, g.invocation, g.deadline, g.now);
  const ready = createVpsWorkerReady(state, input.approval, g.now);
  assert.equal(ready.expiresAt, new Date(g.now + 30000).toISOString());
  const shorter = createVpsGuardianState(input, g.invocation, g.now + 5000, g.now);
  assert.equal(createVpsWorkerReady(shorter, input.approval, g.now).expiresAt, shorter.deadlineAt);
  assert.throws(() => createVpsWorkerReady(shorter, input.approval, g.now + 5000));
});

function guardianFinalizeFixture() {
  const g = guardianStateFixture();
  const state = g.run();
  const consumed = g.f.inputs.approval;
  const ready = createVpsWorkerReady(state, consumed, g.now);
  const started = workerStartRecord(ready, state, consumed, 'd'.repeat(32), g.now);
  g.files.set('vps-connector-worker-started.json', started);
  const storage = {
    ...g.storage,
    exists: (name) => g.files.has(name),
    remove: (name) => assert.ok(g.files.delete(name)),
  };
  const run = () =>
    finalizeVpsGuardianRecords(
      state,
      storage,
      () => {},
      () => g.now + 1000,
    );
  return { g, state, ready, started, storage, run };
}
test('Guardian finalization retains consumed approval and archives exact worker evidence before clearing active ownership', () => {
  const f = guardianFinalizeFixture();
  const completed = f.run();
  assert.deepEqual(completed.started, f.started);
  assert.equal(completed.workerStopped, true);
  assert.equal(f.g.files.has(activeName), false);
  assert.equal(f.g.files.has('vps-connector-worker-started.json'), false);
  assert.equal(f.g.files.has('vps-connector-consumed-' + f.state.approvalId + '.json'), true);
  assert.deepEqual(
    f.g.files.get('vps-connector-completed-' + f.state.approvalId + '.json'),
    completed,
  );
});
test('Guardian finalization refuses remaining resources, wrong worker state and unconfirmed shutdown', () => {
  const f = guardianFinalizeFixture();
  f.g.files.set('vps-connector-resource-firewall.json', {});
  assert.throws(f.run);
  assert.ok(f.g.files.has(activeName));
  const g = guardianFinalizeFixture();
  g.g.files.get('vps-connector-worker-started.json').workerInvocation = '0'.repeat(32);
  assert.throws(g.run);
  assert.ok(g.g.files.has(activeName));
  const h = guardianFinalizeFixture();
  assert.throws(() =>
    finalizeVpsGuardianRecords(h.state, h.storage, () => assert.fail('worker alive')),
  );
  assert.ok(h.g.files.has(activeName));
});
test('Guardian finalization resumes after interruption between archive publication and active removal', () => {
  const f = guardianFinalizeFixture();
  const remove = f.storage.remove;
  f.storage.remove = (name) => {
    if (name === activeName) throw new Error('interrupted');
    remove(name);
  };
  assert.throws(f.run);
  assert.ok(f.g.files.has(activeName));
  f.storage.remove = remove;
  assert.deepEqual(f.run().started, f.started);
  assert.ok(!f.g.files.has(activeName));
});
test('Guardian composition releases ready publication before external Worker start and maps exact resource transitions', async () => {
  const names = [];
  const state = { id: 'fixture' };
  const control = Object.fromEntries(
    [
      'collectAdmission',
      'get',
      'observeReplicas',
      'assertLocal',
      'observeWorker',
      'startWorker',
      'stopWorker',
      'assertWorkerStopped',
      'wait',
      'stopRequested',
    ].map((name) => [
      name,
      async () => {
        names.push(name);
      },
    ]),
  );
  const ops = {
    grant: (kind) => names.push('grant:' + kind),
    revoke: (kind) => names.push('revoke:' + kind),
    verifyResources: () => names.push('verify'),
  };
  const adapters = composeVpsGuardianAdapters(control, {
    consume: async () => state,
    resources: async (s, fn) => {
      assert.equal(s, state);
      fn(ops);
    },
    publishReady: async (s) => {
      assert.equal(s, state);
      names.push('ready');
    },
    finalize: async (s) => {
      assert.equal(s, state);
      names.push('finalize');
    },
  });
  await adapters.grantDirectory(state);
  await adapters.grantSocket(state);
  await adapters.verifyResources(state);
  await adapters.startWorker(state);
  await adapters.revokeSocket(state);
  await adapters.revokeDirectory(state);
  await adapters.finalize(state);
  assert.deepEqual(names, [
    'grant:directory',
    'grant:socket',
    'verify',
    'ready',
    'startWorker',
    'revoke:socket',
    'revoke:directory',
    'finalize',
  ]);
});

function workerObservationFixture() {
  const f = guardianFinalizeFixture();
  const state = f.state;
  const consumed = f.g.f.inputs.approval;
  const connectorId = '00000000-0000-4000-8000-000000000055';
  const row = {
    _SYSTEMD_UNIT: 'ovranto-vps-connector.service',
    _SYSTEMD_INVOCATION_ID: f.started.workerInvocation,
    _BOOT_ID: state.context.bootId.replaceAll('-', ''),
    _PID: '1234',
    _UID: String(state.context.connectorUid),
    _EXE: '/usr/bin/cloudflared',
    MESSAGE: '2026-12-13T05:00:00Z INF Generated Connector ID: ' + connectorId,
  };
  const observed = {
    activeState: 'active',
    subState: 'running',
    invocation: f.started.workerInvocation,
    mainPid: '1234',
    controlPid: '0',
    processIds: ['1234'],
    executable: '/usr/bin/cloudflared',
    binarySha256: state.context.connectorBinarySha256,
    processBinaryIdentity: { dev: '1', ino: '20' },
    installedBinaryIdentity: { dev: '1', ino: '20' },
    uid: state.context.connectorUid,
    cgroup: '/system.slice/ovranto-vps-connector.service',
    processCgroup: '0::/system.slice/ovranto-vps-connector.service',
    startTicks: '123456',
    readyPresent: false,
    bpf: JSON.stringify([
      { id: 1, attach_type: 'cgroup_inet_ingress' },
      { id: 2, attach_type: 'cgroup_inet_egress' },
    ]),
    journal: JSON.stringify(row),
  };
  return {
    f,
    state,
    consumed,
    connectorId,
    row,
    observed,
    run: () => validateRunningWorkerObservation(observed, state, f.started, consumed),
  };
}
test('VPS worker identity derives from exact local journald invocation and process evidence', () => {
  const f = workerObservationFixture();
  assert.equal(f.run(), f.connectorId);
  for (const mutate of [
    (r) => {
      r._PID = '1235';
    },
    (r) => {
      r._UID = '0';
    },
    (r) => {
      r._EXE = '/tmp/cloudflared';
    },
    (r) => {
      r._SYSTEMD_INVOCATION_ID = 'e'.repeat(32);
    },
    (r) => {
      r._BOOT_ID = '0'.repeat(32);
    },
    (r) => {
      r._SYSTEMD_UNIT = 'cloudflared.service';
    },
    (r) => {
      r.MESSAGE = 'untrusted ' + r.MESSAGE;
    },
    (r) => {
      r.MESSAGE = 'Generated Connector ID: 00000000-0000-0000-0000-000000000000';
    },
  ]) {
    const g = workerObservationFixture();
    mutate(g.row);
    g.observed.journal = JSON.stringify(g.row);
    assert.throws(g.run);
  }
  f.observed.journal += '\n' + f.observed.journal;
  assert.throws(f.run);
});
test('VPS worker observation rejects process, binary, cgroup, BPF or readiness drift', () => {
  for (const mutate of [
    (o) => {
      o.processIds.push('1235');
    },
    (o) => {
      o.binarySha256 = '0'.repeat(64);
    },
    (o) => {
      o.processBinaryIdentity.ino = '21';
    },
    (o) => {
      o.uid = 0;
    },
    (o) => {
      o.processCgroup = '0::/';
    },
    (o) => {
      o.bpf = '[]';
    },
    (o) => {
      o.readyPresent = true;
    },
    (o) => {
      o.invocation = '0'.repeat(32);
    },
    (o) => {
      o.startTicks = '0';
    },
    (o) => {
      o.controlPid = '1235';
    },
    (o) => {
      o.activeState = 'failed';
    },
  ]) {
    const f = workerObservationFixture();
    mutate(f.observed);
    assert.throws(f.run);
  }
});
test('VPS stopped-worker proof rejects pending jobs, processes or populated service cgroup', () => {
  const baseline = {
    activeState: 'inactive',
    mainPid: '0',
    controlPid: '0',
    cgroup: '',
    processIds: [],
    cgroupPids: [],
    workerJobs: [],
  };
  assertStoppedWorkerObservation(baseline);
  assertStoppedWorkerObservation({ ...baseline, activeState: 'failed' });
  for (const change of [
    { activeState: 'deactivating' },
    { mainPid: '1234' },
    { controlPid: '1234' },
    { processIds: ['1234'] },
    { cgroupPids: ['1234'] },
    { workerJobs: ['1 start'] },
    { cgroup: '/other' },
  ]) {
    assert.throws(() => assertStoppedWorkerObservation({ ...baseline, ...change }));
  }
});

test('VPS collected admission must bind exact durable approval and live boot context', () => {
  const g = guardianStateFixture();
  const input = g.f.inputs;
  assert.equal(validateCollectedVpsAdmission(input, undefined, g.now), input);
  const state = g.run();
  assert.equal(validateCollectedVpsAdmission(input, state, g.now), input);
  const monitor = {
    ...input,
    phase: 'monitor',
    connectorId: '00000000-0000-4000-8000-000000000055',
  };
  assert.equal(validateCollectedVpsAdmission(monitor, state, g.now + 2000), monitor);
  assert.throws(() => validateCollectedVpsAdmission(monitor, undefined, g.now));
  assert.throws(() =>
    validateCollectedVpsAdmission({ ...monitor, connectorId: undefined }, state, g.now),
  );
  assert.throws(() => validateCollectedVpsAdmission(input, state, g.now + 1001));
  assert.throws(() => validateCollectedVpsAdmission(monitor, state, g.deadline));
  for (const mutate of [
    (i) => {
      i.context.socket.ino = '999';
    },
    (i) => {
      i.identity.bootId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    },
    (i) => {
      i.bootApproval.expiresAt = new Date(g.now + 10000).toISOString();
    },
    (i) => {
      i.approval.ownerOnly = false;
    },
  ]) {
    const changed = structuredClone(input);
    mutate(changed);
    assert.throws(() => validateCollectedVpsAdmission(changed, state, g.now));
  }
});
