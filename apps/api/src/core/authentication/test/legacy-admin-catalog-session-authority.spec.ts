import { ForbiddenException } from '@nestjs/common';
import { LegacyAdminCatalogSessionAuthority } from '../services/legacy-admin-catalog-session-authority.service.js';

describe('LegacyAdminCatalogSessionAuthority', () => {
  const authority = new LegacyAdminCatalogSessionAuthority();
  const now = Date.now();
  const valid = {
    id: 'session',
    userId: 'actor',
    mfa: 'verified',
    createdAt: new Date(now - 1000),
    lastActiveAt: new Date(now),
    expiresAt: new Date(now + 60_000),
    metadata: { purpose: 'admin', adminMfaFlow: 'challenge-v1', adminMfaMethod: 'totp' },
    user: { authInvalidatedAt: null },
  };
  function fixture(row: unknown, locked: unknown[] = [{ id: 'session' }]) {
    return {
      $queryRaw: vi.fn().mockResolvedValue(locked),
      session: { findFirst: vi.fn().mockResolvedValue(row) },
    };
  }
  it('holds the exact owner-bound row and verifies the confirmed factor predicate', async () => {
    const tx = fixture(valid);
    await authority.assertForWrite(tx as never, 'actor', 'session');
    expect(tx.$queryRaw.mock.calls[0]?.[0].join('?')).toContain('FOR SHARE');
    expect(tx.$queryRaw.mock.calls[0]?.slice(1)).toEqual(['session', 'actor']);
    expect(tx.session.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'session',
          userId: 'actor',
          mfa: 'verified',
          user: expect.objectContaining({ mfaAuthenticator: { is: { confirmed: true } } }),
        }),
      }),
    );
  });
  it.each([
    ['missing', null],
    ['expired', { ...valid, expiresAt: new Date(now - 1) }],
    ['idle', { ...valid, lastActiveAt: new Date(now - 16 * 60_000) }],
    ['invalidated', { ...valid, user: { authInvalidatedAt: valid.createdAt } }],
    ['wrong method', { ...valid, metadata: { ...valid.metadata, adminMfaMethod: 'recovery' } }],
    ['wrong flow', { ...valid, metadata: { ...valid.metadata, adminMfaFlow: 'other' } }],
    ['pending', { ...valid, mfa: 'pending' }],
  ])('rejects %s session at the write boundary', async (_label, row) => {
    await expect(
      authority.assertForWrite(fixture(row) as never, 'actor', 'session'),
    ).rejects.toThrow(ForbiddenException);
  });
  it('does not re-read an absent exact row', async () => {
    const tx = fixture(valid, []);
    await expect(authority.assertForWrite(tx as never, 'actor', 'session')).rejects.toThrow(
      ForbiddenException,
    );
    expect(tx.session.findFirst).not.toHaveBeenCalled();
  });
});
