import { fileURLToPath } from 'node:url';

import { readPrivateStagingInventory } from './staging-readiness-inventory.mjs';

export const BETA_GATE_IDS = Object.freeze([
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

const candidateSha = /^[a-f0-9]{40}$/;
const reference = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isReference(value) {
  return typeof value === 'string' && reference.test(value);
}

function isCandidateSha(value) {
  return typeof value === 'string' && candidateSha.test(value);
}

function utcMillis(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value)
  ) {
    return NaN;
  }
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) return NaN;
  const canonical = value.length === 20 ? value.replace('Z', '.000Z') : value;
  return new Date(millis).toISOString() === canonical ? millis : NaN;
}

function gateState(row, manifest, now) {
  if (!row) return 'MISSING';
  if (row.result === 'FAIL') return 'DECLARED_FAIL';
  if (row.result === 'PENDING') return 'PENDING';
  if (row.result !== 'PASS' && row.result !== 'N/A') return 'INVALID_RESULT';
  if (
    !isCandidateSha(row.candidateSha) ||
    row.candidateSha !== manifest.candidateSha ||
    !isReference(row.environmentKey) ||
    row.environmentKey !== manifest.environmentKey
  ) {
    return 'CANDIDATE_OR_ENVIRONMENT_MISMATCH';
  }
  if (!isReference(row.verifierRef) || !isReference(row.evidenceRef)) {
    return 'MISSING_OR_INVALID_REFERENCE';
  }
  const observed = utcMillis(row.observedAtUtc);
  if (!Number.isFinite(observed) || observed > now) return 'INVALID_OBSERVATION_TIME';

  if (row.validUntilUtc !== undefined) {
    const expires = utcMillis(row.validUntilUtc);
    if (!Number.isFinite(expires) || expires <= observed) return 'INVALID_VALIDITY';
    if (expires <= now) return 'EXPIRED';
  } else if (!isReference(row.retestConditionRef)) {
    return 'MISSING_VALIDITY_OR_RETEST_REFERENCE';
  }

  if (row.result === 'N/A') {
    if (row.id === 'G1') return 'OWNER_DECISION_REQUIRED';
    if (!isReference(row.applicabilityRationaleRef) || !isReference(row.ownerAcceptanceRef)) {
      return 'MISSING_APPLICABILITY_REVIEW';
    }
    return 'DECLARED_NA_REQUIRES_REVIEW';
  }
  return 'DECLARED_PASS_REQUIRES_REVIEW';
}

/**
 * Syntactic inventory only: no artifact resolution, signature verification,
 * acceptance of N/A, factual gate PASS or owner approval. Report only
 * fixed field names, gate IDs and diagnostic codes, never input values.
 */
export function inspectBetaReadiness(input, now = Date.now()) {
  if (!Number.isFinite(now)) throw new Error('Invalid review clock');
  const manifest = isObject(input) ? input : {};
  const missing = [];
  if (manifest.schemaVersion !== 1) missing.push('schemaVersion');
  if (!isCandidateSha(manifest.candidateSha)) missing.push('candidateSha');
  if (!isReference(manifest.environmentKey)) missing.push('environmentKey');
  if (!isReference(manifest.signedArtifactsRef)) missing.push('signedArtifactsRef');

  const rows = new Map();
  const duplicateIds = new Set();
  if (!Array.isArray(manifest.gates) || manifest.gates.length > BETA_GATE_IDS.length) {
    missing.push('gates');
  } else {
    for (const row of manifest.gates) {
      if (!isObject(row) || !BETA_GATE_IDS.includes(row.id)) {
        if (!missing.includes('gates')) missing.push('gates');
        continue;
      }
      if (rows.has(row.id)) duplicateIds.add(row.id);
      rows.set(row.id, row);
    }
  }

  const gates = BETA_GATE_IDS.map((id) => ({
    id,
    status: duplicateIds.has(id) ? 'DUPLICATE' : gateState(rows.get(id), manifest, now),
  }));
  const allReferencesListed =
    missing.length === 0 &&
    gates.every(
      ({ status }) =>
        status === 'DECLARED_PASS_REQUIRES_REVIEW' || status === 'DECLARED_NA_REQUIRES_REVIEW',
    );

  return {
    schemaVersion: 1,
    status: allReferencesListed ? 'REFERENCES_LISTED_REVIEW_REQUIRED' : 'INCOMPLETE',
    decision: 'NO_GO',
    missing,
    gates,
    independentVerificationPerformed: false,
    deploymentAuthorized: false,
    invitationsAuthorized: false,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2] || process.argv.length !== 3) {
    console.error('Usage: node scripts/beta-readiness-inventory.mjs <absolute-private-json-path>');
    process.exitCode = 2;
  } else {
    try {
      const report = inspectBetaReadiness(readPrivateStagingInventory(process.argv[2]));
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.status === 'INCOMPLETE' ? 2 : 0;
    } catch {
      console.error('Unable to read or inspect private Beta inventory; details omitted');
      process.exitCode = 1;
    }
  }
}
