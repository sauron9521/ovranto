import { describe, expect, it } from 'vitest';
import { adminMembershipTransitionIntentSchema } from '../repositories/admin-membership-transition.guard.js';

const intent = {
  targetId: 'f09d7567-626e-45d8-99f1-829ce4204fbd',
  expectedEpoch: 'c6fb5620-f896-4c18-95e9-1673cc1705d8',
  expectedRole: 'SUPER_ADMIN',
  action: 'REVOKE',
};

describe('internal membership transition precondition intent', () => {
  it('accepts explicit revoke or role change and normalizes UUIDs', () => {
    expect(
      adminMembershipTransitionIntentSchema.parse({
        ...intent,
        targetId: intent.targetId.toUpperCase(),
        expectedEpoch: intent.expectedEpoch.toUpperCase(),
      }),
    ).toEqual(intent);
    for (const newRole of ['ADMIN', 'MODERATOR', 'SUPER_ADMIN']) {
      expect(
        adminMembershipTransitionIntentSchema.safeParse({
          ...intent,
          action: 'CHANGE_ROLE',
          newRole,
        }).success,
      ).toBe(true);
    }
  });

  it.each([
    { action: 'GRANT' },
    { action: 'CHANGE_ROLE' },
    { action: 'REVOKE', newRole: 'ADMIN' },
    { expectedRole: 'TRAINER' },
    { expectedEpoch: undefined },
    { expectedEpoch: 'stale' },
    { targetId: 'me' },
    { actorId: intent.targetId },
    { proof: 'secret' },
    { revokeSessions: false },
    { origin: 'OPERATOR_BOOTSTRAP' },
  ])('rejects unsupported or ambiguous input %j', (extra) => {
    expect(adminMembershipTransitionIntentSchema.safeParse({ ...intent, ...extra }).success).toBe(
      false,
    );
  });
});
