import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const scenarios = new Map([
  ['health', 200],
  ['profile-cookie', 200],
  ['profile-bearer-v1', 200],
  ['workouts-v1', 200],
  ['trainer-programs', 200],
  ['inbox-v1', 200],
  ['admin-session', 200],
  ['admin-inbox-v1', 200],
  ['guest-denial', 401],
  ['realm-denial', 401],
]);
const metrics = ['latencyMs', 'databaseCalls', 'databaseCallTotalMs'];
const quantiles = ['min', 'p50', 'p95', 'max'];
const sha = /^[a-f0-9]{40}$/;
const label = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function validStats(stats, integer) {
  return quantiles.every((key, i) => {
    const value = stats?.[key];
    return (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= 0 &&
      (!integer || Number.isSafeInteger(value)) &&
      (i === 0 || stats[quantiles[i - 1]] <= value)
    );
  });
}

function validateCapture(capture) {
  requireValue(
    typeof capture?.sourceSha === 'string' &&
      sha.test(capture.sourceSha) &&
      typeof capture.environmentKey === 'string' &&
      label.test(capture.environmentKey) &&
      typeof capture.runId === 'string' &&
      label.test(capture.runId),
    'Invalid capture identity',
  );
  const report = capture.report;
  requireValue(
    report?.schemaVersion === 1 &&
      report.fixture === 'minimal-three-accounts-v1' &&
      report.samples === 25 &&
      report.warmups === 2 &&
      report.concurrency === 1 &&
      report.unexpectedResponses === 0 &&
      typeof report.nodeVersion === 'string' &&
      /^v\d+\.\d+\.\d+$/.test(report.nodeVersion) &&
      typeof report.postgresVersion === 'string' &&
      /^\d{5,6}$/.test(report.postgresVersion) &&
      ['ci', 'local'].includes(report.hostClass) &&
      (report.hostClass === 'ci'
        ? typeof report.workflowSha === 'string' && sha.test(report.workflowSha)
        : report.workflowSha === undefined),
    'Invalid or incompatible report metadata',
  );
  requireValue(
    Array.isArray(report.results) && report.results.length === scenarios.size,
    'Incomplete scenario inventory',
  );
  const rows = new Map();
  for (const entry of report.results) {
    requireValue(
      scenarios.has(entry?.scenario) &&
        !rows.has(entry.scenario) &&
        entry.status === scenarios.get(entry.scenario),
      'Invalid, duplicate or unexpected scenario response',
    );
    for (const mode of ['baseline', 'rehearsal']) {
      for (const metric of metrics) {
        requireValue(
          validStats(entry[mode]?.[metric], metric === 'databaseCalls'),
          'Invalid measurement summary',
        );
      }
      if (entry.status === 200 && entry.scenario !== 'health') {
        requireValue(entry[mode].databaseCalls.min > 0, 'Missing authenticated database evidence');
      }
    }
    rows.set(entry.scenario, entry);
  }
  return rows;
}

/** Review receipts, not provenance attestation: the caller must verify the
 * independent run identities, exact source and matching host configuration. */
export function reviewAuthorizationPerformance(captures) {
  requireValue(Array.isArray(captures) && captures.length === 3, 'Exactly three captures required');
  const rows = captures.map(validateCapture);
  const first = captures[0];
  requireValue(new Set(captures.map((item) => item.runId)).size === 3, 'Repeated run identity');
  for (const capture of captures) {
    requireValue(
      capture.sourceSha === first.sourceSha &&
        capture.environmentKey === first.environmentKey &&
        ['nodeVersion', 'postgresVersion', 'hostClass', 'workflowSha'].every(
          (key) => capture.report[key] === first.report[key],
        ),
      'Mismatched source or measurement environment',
    );
  }
  const results = [...scenarios.keys()].map((scenario) => {
    const observations = rows.map((run) => {
      const { baseline, rehearsal } = run.get(scenario);
      const deltaMs = rehearsal.latencyMs.p95 - baseline.latencyMs.p95;
      const databaseParity = ['p50', 'p95'].every(
        (key) => baseline.databaseCalls[key] === rehearsal.databaseCalls[key],
      );
      return {
        baselineP95Ms: baseline.latencyMs.p95,
        rehearsalP95Ms: rehearsal.latencyMs.p95,
        databaseParity,
        aboveDiagnosticThreshold: deltaMs > 2 && deltaMs > baseline.latencyMs.p95 * 0.1,
      };
    });
    return {
      scenario,
      observations,
      databaseParity: observations.every((row) => row.databaseParity),
      repeatableLatencyFlag: observations.every((row) => row.aboveDiagnosticThreshold),
    };
  });
  return {
    schemaVersion: 1,
    captureCount: 3,
    databaseParity: results.every((row) => row.databaseParity),
    investigateLatency: results.some((row) => row.repeatableLatencyFlag),
    // Even a clean diagnostic is not staging, security or owner approval.
    cutover: 'HOLD',
    results,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    requireValue(process.argv.length === 5, 'Provide three JSON capture files');
    const captures = await Promise.all(
      process.argv.slice(2).map(async (path) => JSON.parse(await readFile(path, 'utf8'))),
    );
    const review = reviewAuthorizationPerformance(captures);
    console.log(JSON.stringify(review, null, 2));
    if (!review.databaseParity || review.investigateLatency) process.exitCode = 1;
  } catch {
    // Do not echo filenames, untrusted report values or parser errors.
    console.error('Authorization performance review: invalid or incompatible captures');
    process.exitCode = 1;
  }
}
