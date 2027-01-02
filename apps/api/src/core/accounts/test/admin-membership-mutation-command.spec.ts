import { describe, expect, it } from 'vitest';
import { adminMembershipMutationCommandSchema } from '../repositories/admin-membership-mutation.js';

const targetId = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const epoch = 'c6fb5620-f896-4c18-95e9-1673cc1705d8';
const grant = { targetId, action: 'GRANT', newRole: 'ADMIN', expected: null };

describe('internal membership mutation command', () => {
  it.each(['SECURITY', 'POLICY', 'USER_REQUEST', 'ERROR_CORRECTION'])(
    'accepts classified reason %s',
    (reasonCode) => {
      expect(adminMembershipMutationCommandSchema.parse({ intent: grant, reasonCode })).toEqual({
        intent: grant,
        reasonCode,
      });
    },
  );
  it.each(['PENDING_REVIEW', 'REVOKED'])(
    'accepts a grant only against explicit %s snapshot',
    (status) => {
      expect(
        adminMembershipMutationCommandSchema.safeParse({
          intent: { ...grant, expected: { status, role: 'ADMIN', epoch } },
          reasonCode: 'POLICY',
        }).success,
      ).toBe(true);
    },
  );
  it.each([
    { expected: undefined },
    { expected: { status: 'ACTIVE', role: 'ADMIN', epoch } },
    { expected: { status: 'REVOKED', role: 'ADMIN' } },
    { expected: { status: 'REVOKED', role: 'ADMIN', epoch, origin: 'OPERATOR_BOOTSTRAP' } },
    { newRole: 'TRAINER' },
    { actorId: targetId },
    { revokeSessions: false },
  ])('rejects unsafe grant intent %j', (patch) => {
    expect(
      adminMembershipMutationCommandSchema.safeParse({
        intent: { ...grant, ...patch },
        reasonCode: 'POLICY',
      }).success,
    ).toBe(false);
  });
  it.each(['free text', '', null, 'user@example.test', undefined])(
    'rejects unclassified reason %s',
    (reasonCode) => {
      expect(
        adminMembershipMutationCommandSchema.safeParse({ intent: grant, reasonCode }).success,
      ).toBe(false);
    },
  );
  it('does not admit actor, proof, correlation payload or arbitrary extra fields', () => {
    for (const extra of [
      { actorId: targetId },
      { password: 'secret' },
      { request: {} },
      { reason: 'details' },
    ]) {
      expect(
        adminMembershipMutationCommandSchema.safeParse({
          intent: grant,
          reasonCode: 'POLICY',
          ...extra,
        }).success,
      ).toBe(false);
    }
  });
});
