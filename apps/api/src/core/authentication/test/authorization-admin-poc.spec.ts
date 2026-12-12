import 'reflect-metadata';

import type { SessionRecord } from '@nestjs/authentication';
import { AuthorizationModule, AuthorizationService, Policy } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AdminMembershipSessionAuthority } from '#core/accounts/public-api';
import {
  permitsPersistedAdminSession,
  persistedAdminTotpMetadata,
} from '../policies/persisted-admin-session.policy.js';

type Principal = { id: string; sessionId: string };
const epoch = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const now = Date.parse('2026-12-04T05:00:00Z');
const principal = { id: 'operator', sessionId: 'exact-session' };
const authority: AdminMembershipSessionAuthority = {
  staffRole: 'SUPER_ADMIN',
  sessionEpoch: epoch,
  authInvalidatedAt: null,
};
const session: SessionRecord = {
  id: principal.sessionId,
  userId: principal.id,
  createdAt: new Date(now - 1000),
  lastActiveAt: new Date(now - 500),
  expiresAt: new Date(now + 1000),
  mfa: 'verified',
  metadata: persistedAdminTotpMetadata(epoch),
};
const required = ['admin.console.read', 'admin.roles.assign'];

// Test-only composition of the existing future membership-v2 predicate.
// Caller still has to establish exact cookie provenance and hold database locks.
@Policy()
class MembershipCandidate {
  permitted(
    user: Principal | null,
    record: SessionRecord,
    current: AdminMembershipSessionAuthority | null,
    requirements: unknown,
    time: number,
  ) {
    return (
      !!user &&
      user.sessionId === record.id &&
      permitsPersistedAdminSession(record, user.id, current, requirements, time)
    );
  }
}

describe('AUTHZ02 persisted Admin fence parity (not a membership cutover)', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [AuthorizationModule.forRoot({ globalGuard: false })],
      providers: [MembershipCandidate],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });

  afterAll(async () => {
    await module?.close();
  });

  const scenarios: Array<{
    label: string;
    record: SessionRecord;
    current: AdminMembershipSessionAuthority | null;
    requirements: unknown;
    expected: boolean;
  }> = [
    {
      label: 'current TOTP session',
      record: session,
      current: authority,
      requirements: required,
      expected: true,
    },
    {
      label: 'missing membership',
      record: session,
      current: null,
      requirements: required,
      expected: false,
    },
    {
      label: 'demoted membership',
      record: session,
      current: { ...authority, staffRole: 'ADMIN' },
      requirements: required,
      expected: false,
    },
    {
      label: 'moderator',
      record: session,
      current: { ...authority, staffRole: 'MODERATOR' },
      requirements: required,
      expected: false,
    },
    {
      label: 'changed epoch',
      record: session,
      current: { ...authority, sessionEpoch: 'c09d7567-626e-45d8-99f1-829ce4204fbd' },
      requirements: required,
      expected: false,
    },
    {
      label: 'invalidated authentication',
      record: session,
      current: { ...authority, authInvalidatedAt: session.createdAt },
      requirements: required,
      expected: false,
    },
    {
      label: 'expired session',
      record: { ...session, expiresAt: new Date(now) },
      current: authority,
      requirements: required,
      expected: false,
    },
    {
      label: 'pending MFA',
      record: { ...session, mfa: 'pending' },
      current: authority,
      requirements: required,
      expected: false,
    },
    {
      label: 'recovery proof',
      record: { ...session, metadata: { ...session.metadata, adminMfaMethod: 'recovery' } },
      current: authority,
      requirements: required,
      expected: false,
    },
    {
      label: 'legacy session',
      record: { ...session, metadata: { purpose: 'admin' } },
      current: authority,
      requirements: required,
      expected: false,
    },
    {
      label: 'unknown permission',
      record: session,
      current: authority,
      requirements: ['admin.future'],
      expected: false,
    },
    {
      label: 'empty permissions',
      record: session,
      current: authority,
      requirements: [],
      expected: false,
    },
  ];
  it.each(scenarios)('preserves $label', async ({ record, current, requirements, expected }) => {
    expect(permitsPersistedAdminSession(record, principal.id, current, requirements, now)).toBe(
      expected,
    );
    expect(
      await authorization.can(
        MembershipCandidate,
        'permitted',
        principal,
        record,
        current,
        requirements,
        now,
      ),
    ).toBe(expected);
  });

  it('rejects a guest, mismatched owner and mismatched exact session even with current authority', async () => {
    for (const user of [
      null,
      { ...principal, id: 'other' },
      { ...principal, sessionId: 'other-session' },
    ]) {
      expect(
        await authorization.can(
          MembershipCandidate,
          'permitted',
          user,
          session,
          authority,
          required,
          now,
        ),
      ).toBe(false);
    }
  });
});
