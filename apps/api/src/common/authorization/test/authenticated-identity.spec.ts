import { describe, expect, it } from 'vitest';
import { projectAuthenticatedActor, projectAuthenticatedOwner } from '../authenticated-identity.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

describe('authenticated identity projection', () => {
  it('projects immutable UUID-only owner identity without interpreting a role', () => {
    const owner = projectAuthenticatedOwner(id);
    expect(owner).toEqual({ id });
    expect(Object.isFrozen(owner)).toBe(true);
    for (const value of [null, undefined, '', 'invalid', { id }, 1]) {
      expect(projectAuthenticatedOwner(value)).toBeNull();
    }
  });

  it.each(['ATHLETE', 'TRAINER', 'ADMIN'] as const)(
    'preserves legacy actor role %s without adding privileges or sensitive fields',
    (role) => {
      const actor = projectAuthenticatedActor({
        id,
        role,
        realm: 'admin',
        assurance: 'totp',
        email: 'fixture@example.invalid',
        permissions: ['*'],
      });
      expect(actor).toEqual({ id, role });
      expect(Object.isFrozen(actor)).toBe(true);
    },
  );

  it('rejects malformed actors without coercion', () => {
    for (const value of [
      null,
      undefined,
      id,
      { id },
      { id, role: 'UNKNOWN' },
      { id: 'invalid', role: 'ATHLETE' },
    ]) {
      expect(projectAuthenticatedActor(value)).toBeNull();
    }
  });
});
