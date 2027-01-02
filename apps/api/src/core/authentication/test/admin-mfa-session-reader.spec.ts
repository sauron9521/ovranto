import { LEGACY_ADMIN_CONSOLE_MEMBERSHIP_FILTER } from '../policies/legacy-admin-membership.filter.js';
import { describe, expect, it, vi } from 'vitest';

import { AdminMfaSessionReader } from '../stores/admin-mfa-session-reader.js';
import { ADMIN_MFA_METADATA, adminMfaSessionScope } from '../stores/admin-mfa-session-scope.js';

function setup() {
  const now = Date.now();
  const row = {
    id: 'session-id',
    userId: 'admin-id',
    mfa: 'verified',
    metadata: { ...ADMIN_MFA_METADATA, adminMfaMethod: 'totp' },
    createdAt: new Date(now - 120_000),
    expiresAt: new Date(now + 60_000),
    lastActiveAt: new Date(now - 120_000),
    user: { authInvalidatedAt: null },
  };
  const prisma = {
    session: {
      findFirst: vi.fn().mockResolvedValue(row),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const config = { get: vi.fn().mockReturnValue('configured') };
  const reader = new AdminMfaSessionReader(prisma as never, config as never);
  return { reader, prisma, config, row };
}

describe('AdminMfaSessionReader', () => {
  it('requires a configured keyring and a scoped persisted row', async () => {
    const { reader, prisma, config } = setup();
    config.get.mockReturnValueOnce(undefined);
    expect(await reader.read('session-id')).toBeNull();
    expect(prisma.session.findFirst).not.toHaveBeenCalled();
    prisma.session.findFirst.mockResolvedValueOnce(null);
    expect(await reader.read('session-id')).toBeNull();
  });

  it('checks provenance, current role and enrolled factor in the database', async () => {
    const { reader, prisma, row } = setup();
    expect(await reader.read(row.id)).toMatchObject({ id: row.id, mfa: 'verified' });
    expect(prisma.session.findFirst).toHaveBeenCalledWith({
      where: {
        ...adminMfaSessionScope(row.id),
        user: {
          role: 'ADMIN',
          status: 'ACTIVE',
          deletedAt: null,
          ...LEGACY_ADMIN_CONSOLE_MEMBERSHIP_FILTER,
          mfaAuthenticator: { is: { confirmed: true } },
        },
      },
      select: expect.any(Object),
    });
    expect(prisma.session.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        ...adminMfaSessionScope(row.id),
        mfa: 'verified',
        userId: row.userId,
        lastActiveAt: row.lastActiveAt,
      }),
      data: { lastActiveAt: expect.any(Date) },
    });
  });

  it('does not slide pending sessions or recently touched verified sessions', async () => {
    const { reader, prisma, row } = setup();
    prisma.session.findFirst.mockResolvedValueOnce({
      ...row,
      mfa: 'pending',
      metadata: ADMIN_MFA_METADATA,
    });
    expect(await reader.read(row.id)).toMatchObject({ mfa: 'pending' });
    row.mfa = 'verified';
    row.lastActiveAt = new Date();
    expect(await reader.read(row.id)).toMatchObject({ mfa: 'verified' });
    expect(prisma.session.updateMany).not.toHaveBeenCalled();
  });

  it.each(['expired', 'idle', 'fence', 'pending'] as const)(
    'rejects %s without refreshing activity',
    async (kind) => {
      const { reader, prisma, row } = setup();
      if (kind === 'expired') row.expiresAt = new Date(0);
      if (kind === 'idle') row.lastActiveAt = new Date(Date.now() - 901_000);
      if (kind === 'fence') {
        prisma.session.findFirst.mockResolvedValueOnce({
          ...row,
          user: { authInvalidatedAt: row.createdAt },
        });
      }
      if (kind === 'pending') {
        prisma.session.findFirst.mockResolvedValueOnce({
          ...row,
          mfa: 'pending',
          metadata: ADMIN_MFA_METADATA,
          createdAt: new Date(Date.now() - 301_000),
        });
      }
      expect(await reader.read(row.id)).toBeNull();
      expect(prisma.session.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, 'password', 'webauthn', 'unknown', true])(
    'rejects a verified session with invalid method %s before touching activity',
    async (method) => {
      const { reader, prisma, row } = setup();
      prisma.session.findFirst.mockResolvedValueOnce({
        ...row,
        metadata: { ...ADMIN_MFA_METADATA, adminMfaMethod: method },
      });
      expect(await reader.read(row.id)).toBeNull();
      expect(prisma.session.updateMany).not.toHaveBeenCalled();
    },
  );

  it('rejects pending rows with verified assurance and retains recovery provenance', async () => {
    const { reader, prisma, row } = setup();
    prisma.session.findFirst.mockResolvedValueOnce({ ...row, mfa: 'pending' });
    expect(await reader.read(row.id)).toBeNull();
    const fence = new Date();
    const recovery = {
      ...row,
      user: { authInvalidatedAt: fence },
      metadata: {
        ...ADMIN_MFA_METADATA,
        adminMfaMethod: 'recovery',
        adminRecoveryFence: fence.toISOString(),
      },
    };
    prisma.session.findFirst.mockResolvedValueOnce(recovery);
    expect(await reader.read(row.id)).toMatchObject({
      metadata: { adminMfaMethod: 'recovery' },
    });
    expect(prisma.session.updateMany).not.toHaveBeenCalled();
    prisma.session.findFirst.mockResolvedValueOnce({
      ...recovery,
      user: { authInvalidatedAt: new Date(fence.getTime() + 1) },
    });
    expect(await reader.read(row.id)).toBeNull();
    prisma.session.findFirst.mockResolvedValueOnce({
      ...recovery,
      createdAt: new Date(Date.now() - 601_000),
    });
    expect(await reader.read(row.id)).toBeNull();
  });

  it('fails closed when activity update loses a concurrent revocation', async () => {
    const { reader, prisma, row } = setup();
    prisma.session.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await reader.read(row.id)).toBeNull();
  });

  it('discards exactly one scoped MFA row, never a global session', async () => {
    const { reader, prisma, row } = setup();
    expect(await reader.discard(row.id)).toBe(true);
    expect(prisma.session.deleteMany).toHaveBeenCalledWith({
      where: adminMfaSessionScope(row.id),
    });
    prisma.session.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect(await reader.discard(row.id)).toBe(false);
  });
});
