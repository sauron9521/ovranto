// AUTHZ09.6.1: offline planning only. No Docker, SSH or mutation adapter.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRecord } from './authz-candidate-admission.mjs';

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
const hex = /^[a-f0-9]{64}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{40}$/;
const noncePattern = /^[a-f0-9]{32}$/;
const services = ['admin', 'api', 'landing', 'mailpit', 'postgres', 'redis', 'trainer', 'web'];
const exact = (object, keys) => assert.deepEqual(Object.keys(object).sort(), [...keys].sort());
const integer = (value) => assert.ok(Number.isSafeInteger(value) && value >= 0);
const timestamp = (value) => {
  const ms = Date.parse(value);
  assert.ok(Number.isFinite(ms) && new Date(ms).toISOString() === value);
  return ms;
};
const unique = (values) => assert.equal(new Set(values).size, values.length);
const noAuthority = () => ({
  rehearsalAuthorized: false,
  deploymentAuthorized: false,
  cutoverAuthorized: false,
  residualRiskAccepted: false,
});

export function validateObservation(observation, now) {
  assert.ok(Number.isFinite(now));
  exact(observation, [
    'observedAt',
    'architecture',
    'docker',
    'resources',
    'containers',
    'recovery',
  ]);
  const at = timestamp(observation.observedAt);
  assert.ok(at <= now && now - at <= 5 * 60_000, 'Host observation stale');
  assert.equal(observation.architecture, 'x86_64');
  exact(observation.docker, ['healthy', 'cgroupVersion', 'rootFilesystemAvailableBytes']);
  assert.equal(typeof observation.docker.healthy, 'boolean');
  assert.equal(observation.docker.cgroupVersion, '2');
  integer(observation.docker.rootFilesystemAvailableBytes);
  const r = observation.resources;
  exact(r, [
    'cpuCount',
    'memoryAvailableBytes',
    'swapUsedBytes',
    'cpuPressureAvg60',
    'memoryPressureAvg60',
    'ioPressureAvg60',
  ]);
  for (const key of ['cpuCount', 'memoryAvailableBytes', 'swapUsedBytes']) integer(r[key]);
  for (const key of ['cpuPressureAvg60', 'memoryPressureAvg60', 'ioPressureAvg60'])
    assert.ok(Number.isFinite(r[key]) && r[key] >= 0 && r[key] <= 100);
  assert.ok(Array.isArray(observation.containers) && observation.containers.length <= 100);
  for (const c of observation.containers) {
    exact(c, ['id', 'name', 'imageId', 'running', 'health']);
    assert.match(c.id, hex);
    assert.match(c.name, /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/);
    assert.match(c.imageId, digest);
    assert.equal(typeof c.running, 'boolean');
    assert.ok(['healthy', 'unhealthy', 'starting', 'none'].includes(c.health));
  }
  unique(observation.containers.map((c) => c.id));
  unique(observation.containers.map((c) => c.name));
  const recovery = observation.recovery;
  exact(recovery, [
    'receiptStatus',
    'receiptSha256',
    'acceptedSourceSha',
    'reviewedAt',
    'recoveryPointAt',
    'latestBackup',
  ]);
  assert.ok(['RECEIPT_VALIDATED_ONLY', 'NOT_VERIFIED'].includes(recovery.receiptStatus));
  if (recovery.receiptStatus === 'RECEIPT_VALIDATED_ONLY') {
    assert.match(recovery.receiptSha256, hex);
    assert.match(recovery.acceptedSourceSha, sha);
    assert.ok(timestamp(recovery.recoveryPointAt) <= timestamp(recovery.reviewedAt));
    assert.ok(timestamp(recovery.reviewedAt) <= at);
  } else {
    for (const key of ['receiptSha256', 'acceptedSourceSha', 'reviewedAt', 'recoveryPointAt'])
      assert.equal(recovery[key], null);
  }
  if (recovery.latestBackup !== null) {
    const b = recovery.latestBackup;
    exact(b, ['completedAt', 'sourceSha', 'evidenceSha256', 'verifiedEncryptedOffHost']);
    assert.match(b.sourceSha, sha);
    assert.match(b.evidenceSha256, hex);
    assert.equal(typeof b.verifiedEncryptedOffHost, 'boolean');
    assert.ok(timestamp(b.completedAt) <= at);
  }
  return observation;
}

const limits = Object.freeze({
  maxMemoryBytes: 3 * GiB,
  maxCpuMillis: 3000,
  maxPids: 512,
  diskReservationBytes: 10 * GiB,
  minRemainingMemoryBytes: 3 * GiB,
  minRemainingDiskBytes: 20 * GiB,
  maxDurationSeconds: 600,
  candidateLifetimeSeconds: 120,
});
const roles = Object.freeze({
  postgres: { memoryMiB: 768, cpuMillis: 750, pids: 128 },
  redis: { memoryMiB: 256, cpuMillis: 250, pids: 64 },
  migrate: { memoryMiB: 768, cpuMillis: 1000, pids: 128 },
  candidateA: { memoryMiB: 512, cpuMillis: 750, pids: 128 },
  candidateB: { memoryMiB: 512, cpuMillis: 750, pids: 128 },
});
const phases = [
  ['postgres', 'redis', 'migrate'],
  ['postgres', 'redis', 'candidateA', 'candidateB'],
];

export function assessPreflight(record, evidence, observation, now, nonce) {
  validateRecord(record);
  assert.equal(evidence.sourceSha, record.sourceSha);
  assert.equal(evidence.status, 'reviewed-not-accepted');
  assert.equal(evidence.verification.summaryStatus, 'EVIDENCE_COLLECTED_REVIEW_REQUIRED');
  assert.equal(evidence.perImageSeverities.critical, 0);
  assert.equal(evidence.ignoredMatchesPerImage, 0);
  for (const key of ['deploymentAuthorized', 'cutoverAuthorized', 'residualRiskAccepted'])
    assert.equal(evidence[key], false);
  validateObservation(observation, now);
  assert.match(nonce, noncePattern);
  const prefix = 'authz-rehearsal-' + nonce;
  const blockers = [];
  const r = observation.resources;
  if (!observation.docker.healthy) blockers.push('DOCKER_UNHEALTHY');
  if (
    r.cpuCount < 6 ||
    r.memoryAvailableBytes < limits.maxMemoryBytes + limits.minRemainingMemoryBytes
  )
    blockers.push('INSUFFICIENT_COMPUTE_HEADROOM');
  if (
    observation.docker.rootFilesystemAvailableBytes <
    limits.diskReservationBytes + limits.minRemainingDiskBytes
  )
    blockers.push('INSUFFICIENT_DOCKER_DISK_HEADROOM');
  if (
    r.swapUsedBytes !== 0 ||
    r.cpuPressureAvg60 > 15 ||
    r.memoryPressureAvg60 > 1 ||
    r.ioPressureAvg60 > 5
  )
    blockers.push('HOST_PRESSURE');
  for (const service of services) {
    const c = observation.containers.find(
      (entry) => entry.name === 'ovranto-staging-home-' + service + '-1',
    );
    if (!c?.running || c.health !== 'healthy') blockers.push('STAGING_UNHEALTHY:' + service);
  }
  if (observation.containers.some((c) => c.running && ['unhealthy', 'starting'].includes(c.health)))
    blockers.push('EXISTING_SERVICE_UNHEALTHY');
  if (observation.containers.some((c) => c.name.startsWith('authz-rehearsal-')))
    blockers.push('EXISTING_REHEARSAL_REQUIRES_REVIEW');
  const recovery = observation.recovery;
  if (
    recovery.receiptStatus !== 'RECEIPT_VALIDATED_ONLY' ||
    now - timestamp(recovery.reviewedAt) > 7 * 86400000
  )
    blockers.push('RECOVERY_REVIEW_UNVERIFIED_OR_STALE');
  const b = recovery.latestBackup;
  if (
    !b ||
    !b.verifiedEncryptedOffHost ||
    b.sourceSha !== recovery.acceptedSourceSha ||
    now - timestamp(b.completedAt) > 26 * 3600000
  )
    blockers.push('FRESH_OFF_HOST_BACKUP_NOT_VERIFIED');

  const phaseBudgets = phases.map((phase) => {
    const memoryBytes = phase.reduce((sum, role) => sum + roles[role].memoryMiB * MiB, 0);
    const cpuMillis = phase.reduce((sum, role) => sum + roles[role].cpuMillis, 0);
    const pids = phase.reduce((sum, role) => sum + roles[role].pids, 0);
    assert.ok(
      memoryBytes <= limits.maxMemoryBytes &&
        cpuMillis <= limits.maxCpuMillis &&
        pids <= limits.maxPids,
    );
    return { roles: phase, memoryBytes, cpuMillis, pids };
  });
  return {
    status: 'HOLD',
    capacityCandidate: blockers.length === 0,
    blockers: [
      ...blockers,
      'OWNER_RESIDUAL_RISK_AND_EXECUTION_APPROVAL_REQUIRED',
      'EXECUTION_ADAPTER_NOT_IMPLEMENTED',
    ],
    sourceSha: record.sourceSha,
    namespace: prefix,
    labels: { 'io.ovranto.authz-rehearsal': nonce },
    network: { name: prefix + '-net', internal: true, publishPorts: false },
    images: {
      candidate: record.candidateRef,
      migrate: record.migrateRef,
      runtime: record.runtimeRef,
    },
    // Dependency fixtures remain separately reviewed; the plan never resolves tags.
    fixtureImagesRequireExactDigestReview: true,
    limits,
    phaseBudgets,
    roleLimits: roles,
    isolation: {
      syntheticOnly: true,
      candidateNonRoot: true,
      candidateReadOnly: true,
      noNewPrivileges: true,
      candidateCapabilities: 'none',
      shareFixtureNamespaceOnly: true,
      hostMounts: false,
      stagingCredentials: false,
      externalEgress: false,
      restartPolicy: 'no',
    },
    protectedContainerIds: observation.containers.map((c) => c.id).sort(),
    ...noAuthority(),
  };
}

// Pure cleanup planning. Later executor must reobserve identities and labels
// immediately before each operation; this function cannot delete anything.
export function planCleanup(plan, created, observed) {
  assert.equal(plan.status, 'HOLD');
  assert.equal(plan.rehearsalAuthorized, false);
  assert.match(plan.namespace, /^authz-rehearsal-[a-f0-9]{32}$/);
  const nonce = plan.namespace.slice('authz-rehearsal-'.length);
  assert.equal(plan.labels['io.ovranto.authz-rehearsal'], nonce);
  assert.ok(Array.isArray(created) && created.length <= 5);
  assert.ok(Array.isArray(observed));
  const ids = created.map((c) => c.id);
  unique(ids);
  unique(created.map((c) => c.role));
  for (const c of created) {
    exact(c, ['id', 'role']);
    assert.match(c.id, hex);
    assert.ok(Object.hasOwn(roles, c.role));
    assert.ok(!plan.protectedContainerIds.includes(c.id));
    const matches = observed.filter((entry) => entry.id === c.id);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].name, plan.namespace + '-' + c.role);
    assert.equal(matches[0].label, nonce);
  }
  // Unknown same-namespace resources are a blocker, not a deletion target.
  for (const c of observed.filter(
    (entry) => entry.label === nonce || entry.name.startsWith(plan.namespace + '-'),
  ))
    assert.ok(ids.includes(c.id), 'Unrecorded rehearsal resource');
  const order = ['candidateB', 'candidateA', 'migrate', 'redis', 'postgres'];
  return {
    status: 'CLEANUP_PLAN_ONLY',
    containerIds: order.flatMap((role) => created.filter((c) => c.role === role).map((c) => c.id)),
    networkRemovalRequiresExactRecordedIdAndEmptyMembership: true,
    removeImages: false,
    removeVolumes: false,
    prune: false,
    ...noAuthority(),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [path, nonce, ...extra] = process.argv.slice(2);
    assert.ok(path && nonce && extra.length === 0);
    const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
    const record = json(
      new URL('../infra/release/authz-candidate-admission-sec05.json', import.meta.url),
    );
    const evidence = json(
      new URL('../infra/release/sec05-independent-evidence.json', import.meta.url),
    );
    console.log(
      JSON.stringify(assessPreflight(record, evidence, json(path), Date.now(), nonce), null, 2),
    );
  } catch {
    console.error('AUTHZ rehearsal preflight refused; HOLD');
    process.exitCode = 1;
  }
}
