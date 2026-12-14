#!/usr/bin/env node
// Opt-in local read-only WAL observer. No database connection or Docker socket.
import assert from 'node:assert/strict';
import { lstat, opendir, realpath, statfs } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reviewArchiveHealth } from './postgres-recovery-b2.mjs';
import { writeMetricsFile } from './monitoring-textfile.mjs';

const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const iso = (value) => {
  if (typeof value !== 'string') return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
};
const countLimit = 100_000;
const maxInputBytes = 32_768;

export function parseConfig(env) {
  const data = env.PGBACKREST_MONITOR_PGDATA;
  const output = env.PGBACKREST_MONITOR_TEXTFILE;
  for (const path of [data, output]) {
    assert.ok(typeof path === 'string' && isAbsolute(path) && !/[\r\n\0]/.test(path));
    assert.equal(resolve(path), path);
  }
  assert.equal(basename(output), 'ovranto_staging_pgbackrest.prom');
  assert.notEqual(data, '/');
  assert.ok(!output.startsWith(data + '/'));
  return { data, output };
}

async function plainDirectory(path) {
  const info = await lstat(path);
  assert.ok(info.isDirectory() && !info.isSymbolicLink());
  assert.equal(await realpath(path), path);
}

export async function observeWal(data, now) {
  assert.ok(Number.isFinite(now));
  const wal = join(data, 'pg_wal');
  const status = join(wal, 'archive_status');
  for (const dir of [data, wal, status]) await plainDirectory(dir);
  let count = 0;
  let oldest = 0;
  let scanned = 0;
  // Restrict names to PostgreSQL WAL, timeline history and backup history markers.
  // Reject unknown ready markers instead of silently claiming an empty queue.
  const ready = /^(?:[0-9A-F]{24}|[0-9A-F]{8}\.history|[0-9A-F]{24}\.[0-9A-F]{8}\.backup)\.ready$/;
  const directory = await opendir(status);
  for await (const entry of directory) {
    assert.ok(++scanned <= countLimit);
    if (!entry.name.endsWith('.ready')) continue;
    assert.ok(ready.test(entry.name) && entry.isFile());
    let marker;
    try {
      marker = await lstat(join(status, entry.name));
    } catch (error) {
      // A concurrently archived marker may vanish. Retry the entire observation
      // on the next poll rather than publish a misleading partial sample.
      throw new Error('WAL queue changed during observation', { cause: error });
    }
    assert.ok(marker.isFile() && !marker.isSymbolicLink());
    assert.ok(Number.isFinite(marker.mtimeMs) && marker.mtimeMs <= now);
    count++;
    oldest = Math.max(oldest, Math.ceil((now - marker.mtimeMs) / 1000));
  }
  const free = async (path) => {
    const fs = await statfs(path, { bigint: true });
    const bytes = Number(fs.bavail * fs.bsize);
    assert.ok(integer(bytes));
    return bytes;
  };
  return {
    walReadyCount: count,
    oldestWalReadyAgeSeconds: oldest,
    freeBytes: Math.min(await free(data), await free(wal)),
  };
}

export function failureDelta(current, previous, now) {
  if (!current || !previous) return undefined;
  const currentAt = iso(current.observedAt);
  const previousAt = iso(previous.observedAt);
  const resetAt = iso(current.statsResetAt);
  if (
    !hash(current.clusterIdentitySha256) ||
    current.clusterIdentitySha256 !== previous.clusterIdentitySha256 ||
    current.statsResetAt !== previous.statsResetAt ||
    !(resetAt <= previousAt && previousAt < currentAt && currentAt <= now) ||
    now - currentAt > 900_000 ||
    currentAt - previousAt > 1_800_000 ||
    !integer(current.failedCount) ||
    !integer(previous.failedCount) ||
    current.failedCount < previous.failedCount
  ) {
    return undefined;
  }
  return current.failedCount - previous.failedCount;
}

export function summarizeObservation(policy, transition, report, local, now) {
  const reportAt = iso(report?.observedAt);
  const trusted =
    report?.profile === 'staging-pgbackrest-operator-observation' &&
    report?.candidateRef === policy.candidateRef &&
    reportAt <= now &&
    now - reportAt <= 900_000 &&
    iso(report?.currentArchiver?.observedAt) === reportAt;
  const input = {
    candidateRef: trusted ? report.candidateRef : undefined,
    observedAt: new Date(now).toISOString(),
    lastVerifiedBackupAt: trusted ? report.lastVerifiedBackupAt : undefined,
    lastVerifiedArchiveProbeAt: trusted ? report.lastVerifiedArchiveProbeAt : undefined,
    repositoryCheckPassed: trusted && report.repositoryCheckPassed === true,
    archiveFailuresSincePreviousObservation: trusted
      ? failureDelta(report.currentArchiver, report.previousArchiver, now)
      : undefined,
    ...local,
  };
  // A report cannot claim a backup or probe after it was collected.
  if (!(iso(input.lastVerifiedBackupAt) <= reportAt)) input.lastVerifiedBackupAt = undefined;
  if (!(iso(input.lastVerifiedArchiveProbeAt) <= reportAt)) {
    input.lastVerifiedArchiveProbeAt = undefined;
  }
  const result = reviewArchiveHealth(policy, transition, input, now);
  return { input, result };
}

export function renderMetrics(sample, now) {
  const value = (n) => (integer(n) ? n : -1);
  const age = (point) => {
    const ms = iso(point);
    return ms <= now ? Math.ceil((now - ms) / 1000) : -1;
  };
  const input = sample.input;
  const metrics = [
    ['last_check_timestamp_seconds', Math.floor(now / 1000), 'Last publication attempt'],
    [
      'observation_healthy',
      Number(sample.result.status === 'OBSERVATION_HEALTHY'),
      'Health classification; not restore proof',
    ],
    ['wal_ready_count', value(input.walReadyCount), 'Pending archive markers; minus one unknown'],
    [
      'wal_oldest_ready_age_seconds',
      value(input.oldestWalReadyAgeSeconds),
      'Oldest pending marker age; minus one unknown',
    ],
    [
      'free_bytes',
      value(input.freeBytes),
      'Minimum available bytes on data and WAL filesystems; minus one unknown',
    ],
    [
      'archive_failures_delta',
      value(input.archiveFailuresSincePreviousObservation),
      'New archive failures; minus one unknown',
    ],
    [
      'backup_age_seconds',
      age(input.lastVerifiedBackupAt),
      'Verified backup age; minus one unknown',
    ],
    [
      'archive_probe_age_seconds',
      age(input.lastVerifiedArchiveProbeAt),
      'Verified remote probe age; minus one unknown',
    ],
  ];
  assert.ok(integer(Math.floor(now / 1000)));
  return metrics
    .map(([suffix, n, help]) => {
      const name = 'ovranto_staging_pgbackrest_' + suffix;
      return (
        '# HELP ' + name + ' ' + help + '\n# TYPE ' + name + ' gauge\n' + name + ' ' + n + '\n'
      );
    })
    .join('');
}

export async function collect(
  policy,
  transition,
  config,
  report,
  now,
  observe = observeWal,
  publish = writeMetricsFile,
) {
  let local = {};
  try {
    local = await observe(config.data, now);
  } catch {
    // Unknown local state must still publish an unhealthy sample.
  }
  const sample = summarizeObservation(policy, transition, report, local, now);
  await publish(config.output, renderMetrics(sample, now));
  return {
    healthy: sample.result.status === 'OBSERVATION_HEALTHY',
    reasons: sample.result.reasons,
  };
}

async function main() {
  try {
    const config = parseConfig(process.env);
    const json = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
    const policy = await json('../infra/release/postgres-recovery-b2.json');
    const transition = await json('../infra/release/postgres-recovery-transition.json');
    let report;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of process.stdin) {
        size += chunk.length;
        if (size > maxInputBytes) throw new Error('Report too large');
        chunks.push(chunk);
      }
      report = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      // Missing or invalid report is unknown, never healthy.
    }
    const result = await collect(policy, transition, config, report, Date.now());
    if (!result.healthy) {
      process.stderr.write('pgBackRest observation unhealthy; metrics published\n');
      process.exitCode = 1;
    }
  } catch {
    process.stderr.write('pgBackRest monitoring failed; no successful publication\n');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

[executed on device: sauron-MS (0fe84f25-0ae3-432c-8c8d-a8d24659522e)]
