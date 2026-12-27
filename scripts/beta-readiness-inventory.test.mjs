import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

import { BETA_GATE_IDS, inspectBetaReadiness } from './beta-readiness-inventory.mjs';

const now = Date.parse('2026-12-27T12:00:00Z');
const candidateSha = 'a'.repeat(40);
const environmentKey = 'isolated-staging-fixture';
const scriptPath = fileURLToPath(new URL('./beta-readiness-inventory.mjs', import.meta.url));

function fixture() {
  return {
    schemaVersion: 1,
    candidateSha,
    environmentKey,
    signedArtifactsRef: 'private-signed-artifacts',
    gates: BETA_GATE_IDS.map((id) => ({
      id,
      candidateSha,
      environmentKey,
      result: 'PASS',
      verifierRef: 'private-verifier',
      evidenceRef: 'private-evidence-' + id,
      observedAtUtc: '2026-12-27T10:00:00Z',
      validUntilUtc: '2026-12-28T10:00:00Z',
    })),
  };
}

function withRow(id, overrides) {
  const input = fixture();
  input.gates = input.gates.map((row) => (row.id === id ? { ...row, ...overrides } : row));
  return input;
}

function inspectRow(id, overrides) {
  const report = inspectBetaReadiness(withRow(id, overrides), now);
  assert.equal(report.decision, 'NO_GO');
  assert.equal(report.status, 'INCOMPLETE');
  return report.gates.find((row) => row.id === id).status;
}

test('canonical gate inventory is complete only as declared references, never approval', () => {
  const input = fixture();
  const report = inspectBetaReadiness(
    { ...input, decision: 'GO', deploymentAuthorized: true, invitationsAuthorized: true },
    now,
  );
  assert.deepEqual(BETA_GATE_IDS, [
    'L1',
    'L2',
    'P1',
    'S1',
    'S2',
    'S3',
    'D1',
    'D2',
    'F1',
    'O1',
    'O2',
    'O3',
    'O4',
    'Q1',
    'A1',
    'G1',
  ]);
  const matrix = readFileSync(new URL('../docs/beta-readiness-gates.md', import.meta.url), 'utf8');
  assert.deepEqual(
    [...matrix.matchAll(/^\| ([LPSDFOQAG]\d) +\|/gm)].map((match) => match[1]),
    BETA_GATE_IDS,
  );
  assert.deepEqual(report.missing, []);
  assert.equal(report.status, 'REFERENCES_LISTED_REVIEW_REQUIRED');
  assert.equal(report.decision, 'NO_GO');
  assert.ok(report.gates.every((row) => row.status === 'DECLARED_PASS_REQUIRES_REVIEW'));
  assert.equal(report.independentVerificationPerformed, false);
  assert.equal(report.deploymentAuthorized, false);
  assert.equal(report.invitationsAuthorized, false);
  assert.doesNotMatch(JSON.stringify(report), /private-|isolated-staging|aaaaaaaa/);
});

test('missing, duplicate, unknown and malformed gates fail closed without echoing values', () => {
  const input = fixture();
  input.gates.pop();
  assert.equal(inspectBetaReadiness(input, now).gates.at(-1).status, 'MISSING');
  input.gates.push({ ...input.gates[0] });
  assert.equal(inspectBetaReadiness(input, now).gates[0].status, 'DUPLICATE');
  input.gates[0] = { id: 'private-unknown-id' };
  const report = inspectBetaReadiness(input, now);
  assert.deepEqual(report.missing, ['gates']);
  assert.equal(report.status, 'INCOMPLETE');
  assert.doesNotMatch(JSON.stringify(report), /private-unknown-id/);

  for (const gates of [null, {}, [null], [...fixture().gates, {}]]) {
    assert.equal(inspectBetaReadiness({ ...fixture(), gates }, now).status, 'INCOMPLETE');
  }
  for (const invalid of [null, [], {}, { schemaVersion: 999 }]) {
    assert.equal(inspectBetaReadiness(invalid, now).status, 'INCOMPLETE');
  }
});

test('exact candidate and environment binding and required header references', () => {
  assert.equal(
    inspectRow('O2', { candidateSha: 'b'.repeat(40) }),
    'CANDIDATE_OR_ENVIRONMENT_MISMATCH',
  );
  assert.equal(
    inspectRow('D1', { environmentKey: 'another-environment' }),
    'CANDIDATE_OR_ENVIRONMENT_MISMATCH',
  );
  assert.equal(inspectRow('L1', { evidenceRef: 'secret value' }), 'MISSING_OR_INVALID_REFERENCE');
  assert.equal(inspectRow('L2', { verifierRef: null }), 'MISSING_OR_INVALID_REFERENCE');
  const report = inspectBetaReadiness({ ...fixture(), signedArtifactsRef: '' }, now);
  assert.deepEqual(report.missing, ['signedArtifactsRef']);
  assert.equal(report.status, 'INCOMPLETE');
});

test('pending, failed and invalid outcomes do not become acceptance', () => {
  assert.equal(inspectRow('S1', { result: 'PENDING' }), 'PENDING');
  assert.equal(inspectRow('S2', { result: 'FAIL' }), 'DECLARED_FAIL');
  assert.equal(inspectRow('S3', { result: 'GO' }), 'INVALID_RESULT');
});

test('future, impossible, expired and missing freshness evidence remains incomplete', () => {
  for (const observedAtUtc of [
    '2026-12-27T12:00:01Z',
    '2026-02-30T10:00:00Z',
    '2026-12-27T10:00:00+00:00',
    '2026-12-27',
  ]) {
    assert.equal(inspectRow('O1', { observedAtUtc }), 'INVALID_OBSERVATION_TIME');
  }
  assert.equal(inspectRow('O3', { validUntilUtc: '2026-12-27T12:00:00Z' }), 'EXPIRED');
  assert.equal(inspectRow('O3', { validUntilUtc: '2026-12-27T10:00:00Z' }), 'INVALID_VALIDITY');
  assert.equal(
    inspectRow('O4', { validUntilUtc: undefined }),
    'MISSING_VALIDITY_OR_RETEST_REFERENCE',
  );
  const report = inspectBetaReadiness(
    withRow('O4', { validUntilUtc: undefined, retestConditionRef: 'retest-on-change' }),
    now,
  );
  assert.equal(report.status, 'REFERENCES_LISTED_REVIEW_REQUIRED');
});

test('N/A requires reviewer evidence and owner rationale; G1 cannot be marked N/A', () => {
  const fields = { result: 'N/A', applicabilityRationaleRef: 'private-rationale' };
  assert.equal(inspectRow('Q1', fields), 'MISSING_APPLICABILITY_REVIEW');
  const reviewed = { ...fields, ownerAcceptanceRef: 'private-acceptance' };
  const report = inspectBetaReadiness(withRow('Q1', reviewed), now);
  assert.equal(report.gates.find((row) => row.id === 'Q1').status, 'DECLARED_NA_REQUIRES_REVIEW');
  assert.equal(report.decision, 'NO_GO');
  assert.equal(inspectRow('G1', reviewed), 'OWNER_DECISION_REQUIRED');
});

test('CLI reports only fixed diagnostics, refuses unsafe inputs and keeps NO_GO', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ovranto-beta-inventory-'));
  try {
    const file = join(directory, 'private-evidence.json');
    const input = fixture();
    for (const row of input.gates) {
      row.observedAtUtc = new Date(Date.now() - 60_000).toISOString();
      row.validUntilUtc = new Date(Date.now() + 60_000).toISOString();
    }
    writeFileSync(file, JSON.stringify(input), { mode: 0o600 });
    const run = () => spawnSync(process.execPath, [scriptPath, file], { encoding: 'utf8' });
    const complete = run();
    assert.equal(complete.status, 0);
    assert.equal(JSON.parse(complete.stdout).decision, 'NO_GO');
    assert.doesNotMatch(complete.stdout, /private-|isolated-staging|aaaaaaaa/);
    assert.equal(complete.stderr, '');

    writeFileSync(file, JSON.stringify({ ...input, gates: [] }));
    const incomplete = run();
    assert.equal(incomplete.status, 2);
    assert.equal(JSON.parse(incomplete.stdout).status, 'INCOMPLETE');

    writeFileSync(file, '{ invalid JSON private-value');
    const malformed = run();
    assert.equal(malformed.status, 1);
    assert.equal(malformed.stdout, '');
    assert.doesNotMatch(malformed.stderr, /private-value|private-evidence/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test.skipIf(process.platform !== 'linux')('rejects a FIFO without blocking', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ovranto-beta-inventory-'));
  try {
    const file = join(directory, 'private-pipe');
    assert.equal(spawnSync('mkfifo', [file]).status, 0);
    const result = spawnSync(process.execPath, [scriptPath, file], {
      encoding: 'utf8',
      timeout: 3000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /private-pipe/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
