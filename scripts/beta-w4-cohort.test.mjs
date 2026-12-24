import { describe, expect, it } from 'vitest';

import { DEFINITION_VERSION, evaluateFixtureW4 } from './beta-w4-cohort.mjs';

const day = 24 * 60 * 60 * 1000;
const epoch = Date.parse('2026-01-01T00:00:00.000Z');
const at = (days) => new Date(epoch + days * day).toISOString();

function fact(id, account, kind, effective, confirmed = effective, ingested = confirmed) {
  return {
    id: 'fixture-fact-' + id,
    account: 'fixture-account-' + account,
    kind,
    effectiveAt: at(effective),
    confirmedAt: at(confirmed),
    ingestedAt: at(ingested),
  };
}

const assignment = 'trainer.program-assigned';
const update = 'trainer.program-updated';
const review = 'trainer.results-reviewed';
const feedback = 'trainer.feedback-submitted';
const workout = 'athlete.workout-completed';
const evaluate = (facts, asOf = 28, coverage = 'complete') =>
  evaluateFixtureW4({ facts, asOf: at(asOf), coverage });

describe('S07 synthetic activation and W4 candidate', () => {
  it('separates role-level cohorts, complete windows, and unique activated accounts', () => {
    const result = evaluate([
      fact(1, 1, assignment, 0),
      fact(2, 1, review, 21),
      fact(3, 1, feedback, 25),
      fact(4, 2, assignment, 0),
      fact(5, 2, update, 20),
      fact(6, 3, assignment, 1), // Full window not yet complete.
      fact(7, 4, review, 22), // Review without an assignment cannot activate.
      fact(8, 1, workout, 0), // Same account; independent role context.
      fact(9, 1, workout, 27),
      fact(10, 5, workout, 0),
      fact(11, 5, workout, 28), // End of W4 is exclusive.
      fact(12, 6, workout, 2),
      fact(13, 7, assignment, 0),
      fact(14, 7, feedback, 23),
    ]);
    expect(result.definitionVersion).toBe(DEFINITION_VERSION);
    expect(result.asOf).toBe(at(28));
    const counts = {
      status: 'calculated',
      activated: 3,
      pendingWindows: 1,
      numerator: 1,
      denominator: 2,
      retention: 0.5,
    };
    expect(result.trainer).toEqual({
      role: 'trainer',
      ...counts,
      activated: 4,
      numerator: 2,
      denominator: 3,
      retention: 2 / 3,
    });
    expect(result.athlete).toEqual({ role: 'athlete', ...counts });
  });

  it('uses elapsed days 22–28, including the first instant and excluding the end', () => {
    const beforeStart = 21 - 1 / day;
    const beforeEnd = 28 - 1 / day;
    const anchor = 0.5; // Not a midnight-based cohort.
    const events = [
      fact(1, 1, assignment, anchor),
      fact(2, 1, assignment, anchor + beforeStart),
      fact(3, 2, assignment, anchor),
      fact(4, 2, update, anchor + 21),
      fact(5, 3, assignment, anchor),
      fact(6, 3, review, anchor + beforeEnd),
      fact(7, 4, assignment, anchor),
      fact(8, 4, feedback, anchor + 28),
    ];
    expect(evaluate(events, anchor + beforeEnd).trainer).toMatchObject({
      activated: 4,
      denominator: 0,
      pendingWindows: 4,
      retention: null,
    });
    expect(evaluate(events, anchor + 28).trainer).toMatchObject({
      numerator: 2,
      denominator: 4,
      retention: 0.5,
    });
  });

  it('uses the earliest confirmed activation and excludes not-yet-ingested facts from as-of', () => {
    const events = [
      fact(1, 1, workout, 5),
      fact(2, 1, workout, 0, 2, 29),
      fact(3, 1, workout, 22, 23, 30),
    ];
    expect(evaluate(events, 28).athlete).toMatchObject({
      activated: 1,
      denominator: 0,
    });
    expect(evaluate(events, 29).athlete).toMatchObject({
      numerator: 0,
      denominator: 1,
    });
    expect(evaluate(events, 30).athlete).toMatchObject({
      numerator: 1,
      denominator: 1,
    });
    expect(evaluate([...events].reverse(), 28)).toEqual(evaluate(events, 28));
  });

  it('deduplicates retries independent of arrival order and rejects conflicting fact IDs', () => {
    const activation = fact(1, 1, assignment, 0);
    const active = fact(2, 1, update, 21);
    const retry = { ...active, ingestedAt: at(25) };
    expect(evaluate([retry, activation, active, activation])).toEqual(
      evaluate([activation, active]),
    );
    expect(() => evaluate([activation, fact(1, 2, assignment, 0)])).toThrow(
      'Conflicting business fact identity',
    );
    expect(() => evaluate([active, fact(2, 1, feedback, 21)])).toThrow(
      'Conflicting business fact identity',
    );
  });

  it('distinguishes unknown coverage, a verified empty cohort, and zero retention', () => {
    const events = [fact(1, 1, assignment, 0)];
    expect(evaluate(events, 28, 'incomplete').trainer).toEqual({
      role: 'trainer',
      status: 'incomplete',
      activated: null,
      pendingWindows: null,
      numerator: null,
      denominator: null,
      retention: null,
    });
    expect(evaluate([], 28).athlete).toMatchObject({
      status: 'insufficient_data',
      numerator: 0,
      denominator: 0,
      retention: null,
    });
    expect(evaluate(events).trainer).toMatchObject({
      status: 'calculated',
      numerator: 0,
      denominator: 1,
      retention: 0,
    });
  });

  it('rejects unsupported events, extraneous private payloads and untrusted timestamps', () => {
    const activation = fact(1, 1, assignment, 0);
    for (const invalid of [
      { ...activation, kind: 'login' },
      { ...activation, kind: 'athlete.local-workout-pending' },
      { ...activation, account: 'person@example.test' },
      { ...activation, feedback: 'private text' },
      { ...activation, effectiveAt: '2026-01-01' },
      { ...activation, confirmedAt: at(-1) },
      { ...activation, ingestedAt: at(-1) },
    ]) {
      expect(() => evaluate([invalid])).toThrow();
    }
    expect(() => evaluateFixtureW4({ asOf: at(28), facts: [activation] })).toThrow(
      'Expected explicit fixture coverage',
    );
    expect(() =>
      evaluateFixtureW4({ asOf: '2026-01-29', coverage: 'complete', facts: [] }),
    ).toThrow('Invalid UTC timestamp');
  });
});
