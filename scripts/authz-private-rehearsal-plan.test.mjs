import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { assessPreflight, planCleanup } from './authz-private-rehearsal-plan.mjs';

const json = (name) =>
  JSON.parse(readFileSync(new URL('../infra/release/' + name, import.meta.url)));
const record = json('authz-candidate-admission-sec05.json');
const evidence = json('sec05-independent-evidence.json');
const now = Date.parse('2026-12-15T18:30:00.000Z');
const nonce = 'a'.repeat(32);
const GiB = 1024 ** 3;
const fixture = () => ({
  observedAt: new Date(now).toISOString(),
  architecture: 'x86_64',
  docker: { healthy: true, cgroupVersion: '2', rootFilesystemAvailableBytes: 84 * GiB },
  resources: {
    cpuCount: 6,
    memoryAvailableBytes: 9 * GiB,
    swapUsedBytes: 0,
    cpuPressureAvg60: 4,
    memoryPressureAvg60: 0,
    ioPressureAvg60: 1,
  },
  containers: ['admin', 'api', 'landing', 'mailpit', 'postgres', 'redis', 'trainer', 'web'].map(
    (role, i) => ({
      name: 'ovranto-staging-home-' + role + '-1',
      id: String(i).repeat(64),
      imageId: 'sha256:' + String(i).repeat(64),
      running: true,
      health: 'healthy',
    }),
  ),
  recovery: {
    receiptStatus: 'RECEIPT_VALIDATED_ONLY',
    receiptSha256: 'b'.repeat(64),
    acceptedSourceSha: '18b48f43e92e40984eb599e21149dc9ed21224b5',
    reviewedAt: '2026-12-13T15:17:23.800Z',
    recoveryPointAt: '2026-12-13T14:36:57.725Z',
    latestBackup: null,
  },
});
const plan = (observation = fixture()) =>
  assessPreflight(record, evidence, observation, now, nonce);

test('capacity alone cannot grant execution; missing fresh backup blocks rehearsal', () => {
  const p = plan();
  assert.equal(p.status, 'HOLD');
  assert.equal(p.capacityCandidate, false);
  assert.ok(p.blockers.includes('FRESH_OFF_HOST_BACKUP_NOT_VERIFIED'));
  assert.equal(p.rehearsalAuthorized, false);
  assert.equal(p.deploymentAuthorized, false);
  assert.equal(p.cutoverAuthorized, false);
  assert.equal(p.residualRiskAccepted, false);
  assert.equal(p.network.internal, true);
  assert.equal(p.network.publishPorts, false);
  assert.equal(p.images.candidate, record.candidateRef);
});

test('even reviewed backup and capacity produce planning evidence only', () => {
  const o = fixture();
  o.recovery.latestBackup = {
    completedAt: '2026-12-15T12:00:00.000Z',
    sourceSha: o.recovery.acceptedSourceSha,
    evidenceSha256: 'c'.repeat(64),
    verifiedEncryptedOffHost: true,
  };
  const p = plan(o);
  assert.equal(p.capacityCandidate, true);
  assert.equal(p.status, 'HOLD');
  assert.equal(p.rehearsalAuthorized, false);
  assert.ok(p.blockers.includes('EXECUTION_ADAPTER_NOT_IMPLEMENTED'));
  for (const budget of p.phaseBudgets) {
    assert.ok(budget.memoryBytes <= 3 * GiB);
    assert.ok(budget.cpuMillis <= 3000);
    assert.ok(budget.pids <= 512);
  }
  assert.equal(p.phaseBudgets[1].roles.includes('migrate'), false);
});

test('reject stale/malformed observation and flag unsafe host or backup state', () => {
  for (const mutate of [
    (o) => {
      o.observedAt = '2026-12-15T18:00:00.000Z';
    },
    (o) => {
      o.resources.memoryAvailableBytes = -1;
    },
    (o) => {
      o.containers.push(o.containers[0]);
    },
    (o) => {
      o.containers[0].imageId = 'latest';
    },
    (o) => {
      o.recovery.reviewedAt = '2026-12-16T00:00:00.000Z';
    },
  ]) {
    const o = fixture();
    mutate(o);
    assert.throws(() => plan(o));
  }
  const o = fixture();
  o.resources.memoryAvailableBytes = 5 * GiB;
  o.resources.swapUsedBytes = 1;
  o.docker.rootFilesystemAvailableBytes = 29 * GiB;
  o.containers[0].health = 'unhealthy';
  o.recovery.latestBackup = {
    completedAt: '2026-12-14T00:00:00.000Z',
    sourceSha: o.recovery.acceptedSourceSha,
    evidenceSha256: 'c'.repeat(64),
    verifiedEncryptedOffHost: true,
  };
  const p = plan(o);
  for (const code of [
    'INSUFFICIENT_COMPUTE_HEADROOM',
    'HOST_PRESSURE',
    'INSUFFICIENT_DOCKER_DISK_HEADROOM',
    'STAGING_UNHEALTHY:admin',
    'FRESH_OFF_HOST_BACKUP_NOT_VERIFIED',
  ])
    assert.ok(p.blockers.includes(code));
});

test('cleanup is reverse ordered, exact-ID and label scoped, never prune', () => {
  const p = plan();
  const created = [
    { role: 'postgres', id: 'e'.repeat(64) },
    { role: 'candidateA', id: 'f'.repeat(64) },
  ];
  const observed = created.map((c) => ({
    id: c.id,
    name: p.namespace + '-' + c.role,
    label: nonce,
  }));
  const cleanup = planCleanup(p, created, observed);
  assert.deepEqual(cleanup.containerIds, [created[1].id, created[0].id]);
  assert.equal(cleanup.prune, false);
  assert.equal(cleanup.removeVolumes, false);
  assert.equal(cleanup.removeImages, false);
  assert.throws(() =>
    planCleanup(p, [{ role: 'postgres', id: p.protectedContainerIds[0] }], observed),
  );
  assert.throws(() =>
    planCleanup(
      p,
      created,
      observed.map((c) => ({ ...c, label: 'b'.repeat(32) })),
    ),
  );
  assert.throws(() =>
    planCleanup(p, created, [
      ...observed,
      { id: 'd'.repeat(64), name: p.namespace + '-unexpected', label: nonce },
    ]),
  );
  assert.throws(() => planCleanup(p, created, observed.slice(1)));
});
