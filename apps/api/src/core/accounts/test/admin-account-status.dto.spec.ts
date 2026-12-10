import { describe, expect, it } from 'vitest';

import {
  adminAccountStatusCommandSchema,
  adminAccountStatusTargetSchema,
} from '../dto/admin-account-status.dto.js';

const uuid = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const suspend = {
  targetId: uuid,
  action: 'SUSPEND',
  expectedStatus: 'ACTIVE',
  reasonCode: 'SECURITY',
} as const;

describe('internal Admin account-status command intent (not yet routed)', () => {
  it.each(['SECURITY', 'POLICY', 'USER_REQUEST', 'ERROR_CORRECTION'] as const)(
    'accepts only the classified reason %s for either transition',
    (reasonCode) => {
      expect(adminAccountStatusTargetSchema.parse(uuid)).toBe(uuid);
      for (const command of [
        { ...suspend, reasonCode },
        { ...suspend, reasonCode, action: 'REACTIVATE', expectedStatus: 'SUSPENDED' },
      ]) {
        expect(adminAccountStatusCommandSchema.parse(command)).toEqual(command);
      }
    },
  );

  it('rejects incomplete or inconsistent commands', () => {
    for (const payload of [
      {},
      { ...suspend, targetId: undefined },
      { ...suspend, reasonCode: undefined },
      { ...suspend, action: undefined },
      { ...suspend, expectedStatus: undefined },
      { ...suspend, action: 'DELETE' },
      { ...suspend, expectedStatus: 'DELETED' },
      { ...suspend, expectedStatus: 'SUSPENDED' },
      { ...suspend, action: 'REACTIVATE' },
    ]) {
      expect(adminAccountStatusCommandSchema.safeParse(payload).success).toBe(false);
    }
  });

  it.each([
    '',
    'SECURITY ',
    'security',
    'unknown',
    'reason\nwith newline',
    'user@example.test',
    null,
  ])('rejects noncanonical or free-form reason %s', (reasonCode) => {
    expect(adminAccountStatusCommandSchema.safeParse({ ...suspend, reasonCode }).success).toBe(
      false,
    );
  });

  it('rejects the legacy free-text payload and unexpected identity, proof or control fields', () => {
    for (const extra of [
      { reason: 'Free-form legacy reason' },
      { actorId: uuid },
      { userId: uuid },
      { role: 'ADMIN' },
      { password: 'proof' },
      { code: '012345' },
      { proof: { password: 'proof', code: '012345' } },
      { revokeSessions: false },
    ]) {
      expect(adminAccountStatusCommandSchema.safeParse({ ...suspend, ...extra }).success).toBe(
        false,
      );
    }
    expect(
      adminAccountStatusCommandSchema.safeParse({
        expectedStatus: 'ACTIVE',
        reason: 'Legacy free text',
      }).success,
    ).toBe(false);
  });

  it.each(['../accounts', 'not-a-uuid', '', uuid + '/sessions'])(
    'rejects invalid target %s',
    (targetId) => {
      expect(adminAccountStatusTargetSchema.safeParse(targetId).success).toBe(false);
      expect(adminAccountStatusCommandSchema.safeParse({ ...suspend, targetId }).success).toBe(
        false,
      );
    },
  );
});
