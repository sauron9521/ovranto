import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { reviewAuthorizationPerformance } from './authorization-performance-review.mjs';

const scenarios = [
  'health',
  'profile-cookie',
  'profile-bearer-v1',
  'workouts-v1',
  'trainer-programs',
  'inbox-v1',
  'admin-session',
  'admin-inbox-v1',
  'guest-denial',
  'realm-denial',
];
const stats = (n) => ({ min: n, p50: n, p95: n, max: n });
const mode = (n, calls) => ({
  latencyMs: stats(n),
  databaseCalls: stats(calls),
  databaseCallTotalMs: stats(calls),
});
function captures() {
  return [1, 2, 3].map((run) => ({
    sourceSha: 'a'.repeat(40),
    environmentKey: 'loopback-test',
    runId: 'run-' + run,
    report: {
      schemaVersion: 1,
      fixture: 'minimal-three-accounts-v1',
      samples: 25,
      warmups: 2,
      concurrency: 1,
      unexpectedResponses: 0,
      nodeVersion: 'v24.22.3',
      postgresVersion: '170012',
      hostClass: 'local',
      results: scenarios.map((scenario) => {
        const denied = scenario.endsWith('denial');
        const calls = denied || scenario === 'health' ? 0 : 3;
        return {
          scenario,
          status: denied ? 401 : 200,
          baseline: mode(10, calls),
          rehearsal: mode(10, calls),
        };
      }),
    },
  }));
}

describe('authorization performance receipt review', () => {
  it('accepts three matched captures but never grants cutover', () => {
    const result = reviewAuthorizationPerformance(captures());
    assert.equal(result.captureCount, 3);
    assert.equal(result.databaseParity, true);
    assert.equal(result.investigateLatency, false);
    assert.equal(result.cutover, 'HOLD');
    assert.equal(result.results.length, 10);
  });

  it('rejects missing and repeated receipts', () => {
    const input = captures();
    assert.throws(() => reviewAuthorizationPerformance(input.slice(0, 2)));
    input[2].runId = input[0].runId;
    assert.throws(() => reviewAuthorizationPerformance(input), /Repeated run/);
  });

  it.each(['sourceSha', 'environmentKey'])('rejects mismatched %s', (key) => {
    const input = captures();
    input[2][key] = key === 'sourceSha' ? 'b'.repeat(40) : 'another-host';
    assert.throws(() => reviewAuthorizationPerformance(input), /Mismatched/);
  });

  it('rejects inconsistent runtime metadata', () => {
    const input = captures();
    input[2].report.postgresVersion = '170013';
    assert.throws(() => reviewAuthorizationPerformance(input), /Mismatched/);
  });

  it('rejects duplicated routes, unexpected status and malformed statistics', () => {
    for (const mutate of [
      (report) => {
        report.results[1].scenario = 'health';
      },
      (report) => {
        report.results[1].status = 403;
      },
      (report) => {
        report.results[1].baseline.latencyMs.p95 = -1;
      },
      (report) => {
        report.results[1].baseline.databaseCalls = stats(1.5);
      },
      (report) => {
        report.unexpectedResponses = 1;
      },
    ]) {
      const input = captures();
      mutate(input[0].report);
      assert.throws(() => reviewAuthorizationPerformance(input));
    }
  });

  it('flags any database count mismatch', () => {
    const input = captures();
    input[1].report.results[1].rehearsal.databaseCalls = stats(4);
    assert.equal(reviewAuthorizationPerformance(input).databaseParity, false);
  });

  it('flags only repeatable latency increases above both thresholds', () => {
    const input = captures();
    input[0].report.results[1].rehearsal.latencyMs = stats(13);
    assert.equal(reviewAuthorizationPerformance(input).investigateLatency, false);
    for (const capture of input) capture.report.results[1].rehearsal.latencyMs = stats(12);
    assert.equal(reviewAuthorizationPerformance(input).investigateLatency, false);
    for (const capture of input) capture.report.results[1].rehearsal.latencyMs = stats(13);
    assert.equal(reviewAuthorizationPerformance(input).investigateLatency, true);
  });

  it('does not echo receipt labels or arbitrary report fields', () => {
    const input = captures();
    input[0].report.private = 'synthetic-sensitive-marker';
    const output = JSON.stringify(reviewAuthorizationPerformance(input));
    assert.ok(!output.includes('synthetic-sensitive-marker'));
    assert.ok(!output.includes('run-1'));
  });
});
