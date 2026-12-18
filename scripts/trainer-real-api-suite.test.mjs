import { describe, expect, it } from 'vitest';

import { selectTrainerWebSpecs } from '../apps/athlete/scripts/trainer-real-api-suite.mjs';

const required = [
  'trainer-web-auth.spec.ts',
  'trainer-web-program-library.spec.ts',
  'trainer-web-draft-batch-save.spec.ts',
  'trainer-web-draft-structural-batch.spec.ts',
  'trainer-web-program-lifecycle.spec.ts',
  'trainer-web-program-assignment.spec.ts',
  'trainer-web-template-library.spec.ts',
  'trainer-web-template-lifecycle.spec.ts',
  'trainer-web-template-sharing.spec.ts',
];

describe('Trainer real-API browser suite', () => {
  it('selects all Trainer Web specs in input order and excludes Athlete specs', () => {
    const extra = 'trainer-web-future.spec.ts';
    expect(selectTrainerWebSpecs(['trainer-program-create.spec.ts', ...required, extra])).toEqual([
      ...required,
      extra,
    ]);
  });

  it('fails closed for missing or duplicate specs', () => {
    expect(() => selectTrainerWebSpecs(required.slice(1))).toThrow(required[0]);
    expect(() => selectTrainerWebSpecs([...required, required[0]])).toThrow('unique');
    expect(() => selectTrainerWebSpecs([])).toThrow('missing required specs');
  });
});
