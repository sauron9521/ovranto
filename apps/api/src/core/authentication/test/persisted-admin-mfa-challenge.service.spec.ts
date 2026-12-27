import { createHash } from 'node:crypto';
import { InMemoryMfaStore, MfaService, type MfaStore } from '@nestjs/authentication';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '#prisma/client';
import type { AdminMembershipSessionAuthority } from '#core/accounts/public-api';
import { persistedAdminPendingMetadata } from '../policies/persisted-admin-session.policy.js';
import { PersistedAdminMfaChallengeService } from '../services/persisted-admin-mfa-challenge.service.js';
import { AUTH_ACCOUNT_THROTTLE_POLICIES } from '../services/auth-account-throttle.service.js';

const userId = '11111111-1111-4111-8111-111111111111';
const token = 'A'.repeat(43);
const id = createHash('sha256').update(token).digest('base64url');
const epoch = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const keyring = createHash('sha256').update('membership-v2 test key').digest('base64url');
const authority: AdminMembershipSessionAuthority = {
  staffRole: 'SUPER_ADMIN',
  sessionEpoch: epoch,
  authInvalidatedAt: null,
};
type Work = (tx: Prisma.TransactionClient, store: MfaStore) => Promise<unknown>;

function setup() {
  const now = Date.now();
  const row = {
    id,
    userId,
    mfa: 'pending',
    metadata: persistedAdminPendingMetadata(epoch),
    createdAt: new Date(now - 1000),
    lastActiveAt: new Date(now - 500),
    expiresAt: new Date(now + 60_000),
  };
  const owner = { passwordHash: 'fixture-hash', authInvalidatedAt: null };
  const tx = {
    user: { findUnique: vi.fn().mockResolvedValue(owner) },
    session: {
      findFirst: vi.fn().mockResolvedValue(row),
      create: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    mfaLifecycleAudit: { create: vi.fn().mockResolvedValue({}) },
    $queryRaw: vi.fn().mockResolvedValue([{ id }]),
  };
  const memberships = { readSessionAuthorityForWrite: vi.fn().mockResolvedValue(authority) };
  const factors = {
    withLockedOwner: vi.fn((_owner: string, work: Work) =>
      work(tx as unknown as Prisma.TransactionClient, new InMemoryMfaStore()),
    ),
  };
  const passwords = { verify: vi.fn().mockResolvedValue(true) };
  const throttle = { assertAllowed: vi.fn().mockResolvedValue(undefined) };
  const config = {
    get: vi.fn().mockReturnValue(keyring),
    getOrThrow: vi.fn().mockReturnValue('independent-signing-secret'),
  };
  const service = new PersistedAdminMfaChallengeService(
    tx as never,
    memberships as never,
    factors as never,
    passwords as never,
    throttle as never,
    config as never,
  );
  return { service, tx, memberships, factors, passwords, throttle, config, row };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('PersistedAdminMfaChallengeService', () => {
  it('fails closed without an encryption keyring', async () => {
    const { service, config, tx } = setup();
    config.get.mockReturnValue(undefined);
    await expect(service.begin(userId, 'password')).rejects.toMatchObject({ status: 503 });
    await expect(service.complete(token, '123456')).rejects.toMatchObject({ status: 503 });
    expect(tx.session.create).not.toHaveBeenCalled();
  });

  it('requires password proof and current eligible membership before issuing', async () => {
    const { service, passwords, memberships, tx, factors, throttle } = setup();
    passwords.verify.mockResolvedValueOnce(false);
    expect(await service.begin(userId, 'wrong')).toBeNull();
    expect(factors.withLockedOwner).not.toHaveBeenCalled();
    memberships.readSessionAuthorityForWrite.mockResolvedValueOnce(null);
    expect(await service.begin(userId, 'password')).toBeNull();
    memberships.readSessionAuthorityForWrite.mockResolvedValueOnce({
      ...authority,
      staffRole: 'MODERATOR',
    });
    expect(await service.begin(userId, 'password')).toBeNull();
    expect(tx.session.create).not.toHaveBeenCalled();
    expect(throttle.assertAllowed).toHaveBeenCalledWith(
      userId,
      AUTH_ACCOUNT_THROTTLE_POLICIES.adminMfaSignIn,
    );
  });

  it('uses dummy password verification for unknown and unenrolled accounts', async () => {
    const { service, passwords, tx, factors } = setup();
    expect(await service.begin(undefined, 'password')).toBeNull();
    expect(tx.user.findUnique).not.toHaveBeenCalled();
    tx.user.findUnique.mockResolvedValueOnce(null);
    expect(await service.begin(userId, 'password')).toBeNull();
    expect(passwords.verify.mock.calls).toEqual([
      ['password', undefined],
      ['password', undefined],
    ]);
    expect(factors.withLockedOwner).not.toHaveBeenCalled();
    expect(tx.session.create).not.toHaveBeenCalled();
  });

  it('rejects changed credentials after acquiring owner and membership locks', async () => {
    const { service, tx } = setup();
    tx.user.findUnique
      .mockResolvedValueOnce({ passwordHash: 'fixture-hash', authInvalidatedAt: null })
      .mockResolvedValueOnce({ passwordHash: 'changed', authInvalidatedAt: null });
    expect(await service.begin(userId, 'password')).toBeNull();
    expect(tx.session.create).not.toHaveBeenCalled();
  });

  it('returns an opaque pending token and persists only its digest', async () => {
    const { service, tx } = setup();
    const result = await service.begin(userId, 'password');
    expect(result?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const digest = createHash('sha256').update(result!.token).digest('base64url');
    expect(result?.session.id).toBe(digest);
    expect(result?.session.mfa).toBe('pending');
    expect(result?.session.metadata).toEqual(persistedAdminPendingMetadata(epoch));
    expect(tx.session.create).toHaveBeenCalledWith({ data: result!.session });
    expect(JSON.stringify(tx.session.create.mock.calls)).not.toContain(result!.token);
  });

  it('rejects malformed input before lookup and stale membership before proof', async () => {
    const { service, tx, memberships } = setup();
    const proof = vi.spyOn(MfaService.prototype, 'verifyTotp');
    expect(await service.complete('bad', '123456')).toBeNull();
    expect(await service.complete(token, 'bad')).toBeNull();
    expect(tx.session.findFirst).not.toHaveBeenCalled();
    memberships.readSessionAuthorityForWrite.mockResolvedValueOnce(null);
    expect(await service.complete(token, '123456')).toBeNull();
    expect(proof).not.toHaveBeenCalled();
  });

  it('does not rotate or audit unsuccessful TOTP', async () => {
    const { service, tx, throttle } = setup();
    vi.spyOn(MfaService.prototype, 'verifyTotp').mockResolvedValueOnce(false);
    expect(await service.complete(token, '123456')).toBeNull();
    expect(throttle.assertAllowed).toHaveBeenCalledWith(
      userId,
      AUTH_ACCOUNT_THROTTLE_POLICIES.adminMfaChallenge,
    );
    expect(tx.session.deleteMany).not.toHaveBeenCalled();
    expect(tx.session.create).not.toHaveBeenCalled();
    expect(tx.mfaLifecycleAudit.create).not.toHaveBeenCalled();
  });

  it('rotates only after successful proof and writes the existing audit event', async () => {
    const { service, tx, row } = setup();
    vi.spyOn(MfaService.prototype, 'verifyTotp').mockResolvedValueOnce(true);
    const result = await service.complete(token, '123456');
    expect(result?.session.id).not.toBe(id);
    expect(result?.token).not.toBe(token);
    expect(result?.session.createdAt).toEqual(row.createdAt);
    expect(result?.session.metadata).toEqual({
      ...persistedAdminPendingMetadata(epoch),
      adminMfaMethod: 'totp',
    });
    expect(tx.session.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.mfaLifecycleAudit.create).toHaveBeenCalledWith({
      data: { userId, action: 'ADMIN_TOTP_CHALLENGE_VERIFIED' },
    });
  });

  it('denies after rollback when the challenge expires during successful proof', async () => {
    vi.useFakeTimers();
    const { service, tx, row } = setup();
    vi.spyOn(MfaService.prototype, 'verifyTotp').mockImplementationOnce(() => {
      vi.setSystemTime(row.expiresAt);
      return Promise.resolve(true);
    });
    await expect(service.complete(token, '123456')).resolves.toBeNull();
    expect(tx.session.create).not.toHaveBeenCalled();
    expect(tx.mfaLifecycleAudit.create).not.toHaveBeenCalled();
  });

  it('propagates unexpected rotation failure while the challenge is still eligible', async () => {
    const { service, tx } = setup();
    vi.spyOn(MfaService.prototype, 'verifyTotp').mockResolvedValueOnce(true);
    // The initial lock succeeds but the rotation writer unexpectedly loses it.
    tx.$queryRaw.mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([]);
    await expect(service.complete(token, '123456')).rejects.toThrow(
      'Persisted Admin challenge rotation failed',
    );
    expect(tx.session.create).not.toHaveBeenCalled();
    expect(tx.mfaLifecycleAudit.create).not.toHaveBeenCalled();
  });
});
