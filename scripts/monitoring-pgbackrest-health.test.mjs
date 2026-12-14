import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  collect,
  failureDelta,
  observeWal,
  parseConfig,
  summarizeObservation,
} from './monitoring-pgbackrest-health.mjs';

const json = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const policy = await json('../infra/release/postgres-recovery-b2.json');
const transition = await json('../infra/release/postgres-recovery-transition.json');
const now = Date.parse('2026-12-14T12:00:00.000Z');
const config = {
  data: '/private/pgdata',
  output: '/metrics/ovranto_staging_pgbackrest.prom',
};

function report() {
  const current = {
    observedAt: '2026-12-14T11:59:00.000Z',
    clusterIdentitySha256: 'a'.repeat(64),
    statsResetAt: '2026-12-14T10:00:00.000Z',
    failedCount: 3,
  };
  return {
    profile: 'staging-pgbackrest-operator-observation',
    candidateRef: policy.candidateRef,
    observedAt: current.observedAt,
    lastVerifiedBackupAt: '2026-12-14T02:05:00.000Z',
    lastVerifiedArchiveProbeAt: '2026-12-14T11:55:00.000Z',
    repositoryCheckPassed: true,
    currentArchiver: current,
    previousArchiver: { ...current, observedAt: '2026-12-14T11:54:00.000Z' },
  };
}

const local = { walReadyCount: 0, oldestWalReadyAgeSeconds: 0, freeBytes: 20 * 1024 ** 3 };

test('uses only absolute reviewed paths and separate fixed metrics filename', () => {
  const env = {
    PGBACKREST_MONITOR_PGDATA: config.data,
    PGBACKREST_MONITOR_TEXTFILE: config.output,
  };
  assert.deepEqual(parseConfig(env), config);
  for (const patch of [
    { PGBACKREST_MONITOR_PGDATA: '/' },
    { PGBACKREST_MONITOR_PGDATA: 'relative' },
    { PGBACKREST_MONITOR_PGDATA: '/private/../pgdata' },
    { PGBACKREST_MONITOR_TEXTFILE: '/metrics/other.prom' },
    { PGBACKREST_MONITOR_TEXTFILE: config.data + '/ovranto_staging_pgbackrest.prom' },
  ]) {
    assert.throws(() => parseConfig({ ...env, ...patch }));
  }
});

test('observes real synthetic archive markers and available disk space without changing files', async () => {
  const data = await mkdtemp(join(tmpdir(), 'wal-health-'));
  try {
    const status = join(data, 'pg_wal', 'archive_status');
    await mkdir(status, { recursive: true });
    const first = join(status, '000000010000000000000001.ready');
    const second = join(status, '000000010000000000000002.ready');
    await writeFile(first, '');
    await writeFile(second, '');
    await writeFile(join(status, '000000010000000000000003.done'), '');
    await utimes(first, new Date(now - 125_000), new Date(now - 125_000));
    await utimes(second, new Date(now - 30_000), new Date(now - 30_000));
    const result = await observeWal(data, now);
    assert.equal(result.walReadyCount, 2);
    assert.equal(result.oldestWalReadyAgeSeconds, 125);
    assert.ok(Number.isSafeInteger(result.freeBytes) && result.freeBytes >= 0);
    assert.equal(await readFile(first, 'utf8'), '');
    await symlink(first, join(status, '000000010000000000000004.ready'));
    await assert.rejects(observeWal(data, now));
  } finally {
    await rm(data, { recursive: true, force: true });
  }
});

test('counter resets, stale samples, missing history and different cluster identity are unknown', () => {
  const r = report();
  assert.equal(failureDelta(r.currentArchiver, r.previousArchiver, now), 0);
  assert.equal(failureDelta({ ...r.currentArchiver, failedCount: 5 }, r.previousArchiver, now), 2);
  for (const patch of [
    { statsResetAt: '2026-12-14T11:58:00.000Z' },
    { failedCount: 0 },
    { clusterIdentitySha256: 'b'.repeat(64) },
    { observedAt: '2026-12-14T11:54:00.000Z' },
    { observedAt: '2026-12-14T12:01:00.000Z' },
  ]) {
    assert.equal(
      failureDelta({ ...r.currentArchiver, ...patch }, r.previousArchiver, now),
      undefined,
    );
  }
  assert.equal(failureDelta(r.currentArchiver, undefined, now), undefined);
});

test('requires fresh trusted report and rejects future or missing evidence', () => {
  assert.equal(
    summarizeObservation(policy, transition, report(), local, now).result.status,
    'OBSERVATION_HEALTHY',
  );
  for (const patch of [
    { observedAt: '2026-12-14T11:00:00.000Z' },
    { previousArchiver: undefined },
    { repositoryCheckPassed: false },
    { lastVerifiedArchiveProbeAt: '2026-12-14T12:00:00.000Z' },
    { candidateRef: 'latest' },
  ]) {
    assert.equal(
      summarizeObservation(policy, transition, { ...report(), ...patch }, local, now).result.status,
      'HOLD',
    );
  }
});

test('publishes fixed numeric metrics, including unknown and failed samples', async () => {
  const calls = [];
  const publish = async (path, value) => calls.push({ path, value });
  const result = await collect(
    policy,
    transition,
    config,
    report(),
    now,
    async () => local,
    publish,
  );
  assert.equal(result.healthy, true);
  assert.equal(calls[0].path, config.output);
  assert.match(calls[0].value, /ovranto_staging_pgbackrest_observation_healthy 1\n/);
  assert.doesNotMatch(calls[0].value, /private\/pgdata|a{64}|ghcr\.io/);
  const failure = await collect(
    policy,
    transition,
    config,
    undefined,
    now,
    async () => {
      throw new Error('private input path');
    },
    publish,
  );
  assert.equal(failure.healthy, false);
  assert.match(calls[1].value, /ovranto_staging_pgbackrest_wal_ready_count -1\n/);
  assert.match(calls[1].value, /ovranto_staging_pgbackrest_observation_healthy 0\n/);
  assert.doesNotMatch(calls[1].value, /private input path/);
  await assert.rejects(
    collect(
      policy,
      transition,
      config,
      report(),
      now,
      async () => local,
      async () => {
        throw new Error('write failure');
      },
    ),
  );
});

[executed on device: sauron-MS (0fe84f25-0ae3-432c-8c8d-a8d24659522e)]
