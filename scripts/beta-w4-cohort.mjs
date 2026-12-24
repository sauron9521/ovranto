// Offline synthetic-fixture evaluator for S07/A1. No production readers or tracking.
const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFINITION_VERSION = 's07-w4-fixture-v1';
const eventTypes = new Map([
  ['trainer.program-assigned', { role: 'trainer', activates: true }],
  ['trainer.program-updated', { role: 'trainer', activates: false }],
  ['trainer.results-reviewed', { role: 'trainer', activates: false }],
  ['trainer.feedback-submitted', { role: 'trainer', activates: false }],
  ['athlete.workout-completed', { role: 'athlete', activates: true }],
]);

function utc(value, label) {
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== value) {
    throw new Error('Invalid UTC timestamp: ' + label);
  }
  return timestamp;
}

function fixtureFact(fact) {
  const allowed = ['id', 'account', 'kind', 'effectiveAt', 'confirmedAt', 'ingestedAt'];
  if (
    !fact ||
    typeof fact !== 'object' ||
    Object.keys(fact).length !== allowed.length ||
    !allowed.every((key) => Object.hasOwn(fact, key)) ||
    typeof fact.id !== 'string' ||
    !/^fixture-fact-[0-9]+$/.test(fact.id) ||
    typeof fact.account !== 'string' ||
    !/^fixture-account-[0-9]+$/.test(fact.account) ||
    !eventTypes.has(fact.kind)
  ) {
    throw new Error('Expected a minimized synthetic confirmed business fact');
  }
  const effective = utc(fact.effectiveAt, 'effectiveAt');
  const confirmed = utc(fact.confirmedAt, 'confirmedAt');
  const ingested = utc(fact.ingestedAt, 'ingestedAt');
  if (effective > confirmed || confirmed > ingested) {
    throw new Error('Invalid fact timestamp order');
  }
  return { ...fact, effective, confirmed, ingested };
}

function sameFact(left, right) {
  return (
    left.account === right.account &&
    left.kind === right.kind &&
    left.effective === right.effective &&
    left.confirmed === right.confirmed
  );
}

function unavailable(role) {
  return {
    role,
    status: 'incomplete',
    activated: null,
    pendingWindows: null,
    numerator: null,
    denominator: null,
    retention: null,
  };
}

function measure(role, accounts, asOf) {
  let activated = 0;
  let numerator = 0;
  let denominator = 0;
  for (const facts of accounts.values()) {
    const relevant = facts.filter((fact) => eventTypes.get(fact.kind).role === role);
    const anchors = relevant.filter((fact) => eventTypes.get(fact.kind).activates);
    if (anchors.length === 0) continue;
    activated++;
    const anchor = Math.min(...anchors.map((fact) => fact.effective));
    const start = anchor + 21 * DAY_MS;
    const end = anchor + 28 * DAY_MS;
    if (asOf < end) continue;
    denominator++;
    if (relevant.some((fact) => fact.effective >= start && fact.effective < end)) numerator++;
  }
  return {
    role,
    status: denominator === 0 ? 'insufficient_data' : 'calculated',
    activated,
    pendingWindows: activated - denominator,
    numerator,
    denominator,
    retention: denominator === 0 ? null : numerator / denominator,
  };
}

/**
 * Evaluate one complete synthetic snapshot as of an exact UTC instant.
 * The caller must declare coverage of all relevant historical facts through asOf.
 * Incomplete coverage is not a zero cohort. The candidate uses elapsed UTC days,
 * not reporting-local calendar dates; late verified facts can revise later snapshots.
 */
export function evaluateFixtureW4({ asOf, coverage, facts }) {
  const cutoff = utc(asOf, 'asOf');
  if (!['complete', 'incomplete'].includes(coverage) || !Array.isArray(facts)) {
    throw new Error('Expected explicit fixture coverage and fact array');
  }

  const unique = new Map();
  for (const input of facts) {
    const fact = fixtureFact(input);
    if (fact.ingested > cutoff) continue;
    const previous = unique.get(fact.id);
    if (previous && !sameFact(previous, fact)) {
      throw new Error('Conflicting business fact identity');
    }
    // Retries may have different ingestion times; count the canonical fact once.
    if (!previous || fact.ingested < previous.ingested) unique.set(fact.id, fact);
  }
  const accounts = new Map();
  for (const fact of unique.values()) {
    if (!accounts.has(fact.account)) accounts.set(fact.account, []);
    accounts.get(fact.account).push(fact);
  }
  const report = (role) =>
    coverage === 'complete' ? measure(role, accounts, cutoff) : unavailable(role);
  return {
    definitionVersion: DEFINITION_VERSION,
    asOf,
    trainer: report('trainer'),
    athlete: report('athlete'),
  };
}
