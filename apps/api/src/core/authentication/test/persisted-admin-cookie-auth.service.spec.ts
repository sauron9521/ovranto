import { createHash, randomBytes } from 'node:crypto';
import type { SessionRecord } from '@nestjs/authentication';
import type { Prisma } from '#prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  PersistedAdminCookieAuthService,
  readPersistedAdminCookie,
} from '../services/persisted-admin-cookie-auth.service.js';
import {
  persistedAdminPendingMetadata,
  persistedAdminTotpMetadata,
} from '../policies/persisted-admin-session.policy.js';

const origin = 'https://admin.example.test';
const credentials = { email: 'owner@example.test', password: 'password' };
const epoch = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const token = randomBytes(32).toString('base64url');

function issue(state: 'pending' | 'verified') {
  const raw = randomBytes(32).toString('base64url');
  const now = new Date();
  const session: SessionRecord = {
    id: createHash('sha256').update(raw).digest('base64url'),
    userId: 'owner',
    mfa: state,
    createdAt: now,
    lastActiveAt: now,
    expiresAt: new Date(now.getTime() + 60_000),
    metadata:
      state === 'pending'
        ? persistedAdminPendingMetadata(epoch)
        : persistedAdminTotpMetadata(epoch),
  };
  return { token: raw, session };
}

function setup() {
  const config = { get: () => origin, getOrThrow: () => origin };
  const challenges = { begin: vi.fn(), complete: vi.fn() };
  const authority = { resolve: vi.fn(), recordActivity: vi.fn(), revokeAll: vi.fn() };
  const sessions = { discardPersistedAdminSession: vi.fn<(id: string) => Promise<void>>() };
  const accounts = { findCredentials: vi.fn().mockResolvedValue({ id: 'owner' }) };
  sessions.discardPersistedAdminSession.mockResolvedValue(undefined);
  const service = new PersistedAdminCookieAuthService(
    config as never,
    challenges as never,
    authority as never,
    sessions,
    accounts,
  );
  const response = { append: vi.fn() };
  const request = {
    method: 'POST',
    headers: { origin, cookie: `__Host-admin-sid=${token}` },
  };
  return { service, challenges, authority, sessions, accounts, response, request };
}

describe('persisted Admin browser boundary', () => {
  it('reads one canonical dedicated cookie only', () => {
    const { request } = setup();
    expect(readPersistedAdminCookie(request)).toBe(token);
    for (const cookie of [
      `__Host-sid=${token}`,
      `__Host-admin-sid=${token}; __Host-admin-sid=${token}`,
      `__Host-admin-sid=; __Host-admin-sid=${token}`,
      '__Host-admin-sid=bad',
      `__Host-admin-sid="%${token}"`,
      `__Host-admin-sid=${'B'.repeat(43)}`,
    ]) {
      expect(readPersistedAdminCookie({ ...request, headers: { cookie } })).toBeNull();
    }
    const cookie = `__Host-sid=ordinary; __Host-admin-sid=${token}`;
    expect(readPersistedAdminCookie({ ...request, headers: { cookie } })).toBe(token);
  });

  it('requires a trusted explicit POST Origin before browser writes', async () => {
    const { service, challenges, authority, sessions, accounts, response } = setup();
    const tx = {} as Prisma.TransactionClient;
    for (const request of [
      { method: 'GET', headers: { origin } },
      { method: 'POST', headers: {} },
      { method: 'POST', headers: { origin: 'https://app.example.test' } },
      { method: 'POST', headers: { origin, referer: 'https://foreign.example.test/' } },
    ]) {
      await expect(
        service.resolvePostPrincipal(tx, request, ['admin.accounts.manage']),
      ).rejects.toThrow();
      await expect(service.signIn(credentials, request, response)).rejects.toThrow();
      await expect(service.complete('123456', request, response as never)).rejects.toThrow();
      await expect(service.signOut(request, response as never)).rejects.toThrow();
      await expect(service.recordActivity(tx, request)).rejects.toThrow();
      await expect(service.revokeAll(request, response as never)).rejects.toThrow();
    }
    expect(challenges.begin).not.toHaveBeenCalled();
    expect(challenges.complete).not.toHaveBeenCalled();
    expect(authority.resolve).not.toHaveBeenCalled();
    expect(authority.recordActivity).not.toHaveBeenCalled();
    expect(authority.revokeAll).not.toHaveBeenCalled();
    expect(accounts.findCredentials).not.toHaveBeenCalled();
    expect(sessions.discardPersistedAdminSession).not.toHaveBeenCalled();
    expect(response.append).not.toHaveBeenCalled();
  });

  it('clears only the dedicated cookie after bulk revocation commits', async () => {
    const { service, authority, request, response } = setup();
    let finish!: (accepted: boolean) => void;
    const transaction = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    authority.revokeAll.mockReturnValue(transaction);

    const revoke = service.revokeAll(request, response as never);
    expect(authority.revokeAll).toHaveBeenCalledExactlyOnceWith(
      createHash('sha256').update(token).digest('base64url'),
    );
    expect(response.append).not.toHaveBeenCalled();
    finish(true);
    await expect(revoke).resolves.toBe(true);
    expect(response.append).toHaveBeenCalledExactlyOnceWith(
      'Set-Cookie',
      '__Host-admin-sid=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict',
    );
  });

  it('leaves cookies intact on bulk revocation denial or storage failure', async () => {
    const { service, authority, request, response } = setup();
    const ordinary = { method: 'POST', headers: { origin, cookie: `__Host-sid=${token}` } };
    await expect(service.revokeAll(ordinary, response as never)).resolves.toBe(false);
    expect(authority.revokeAll).not.toHaveBeenCalled();
    authority.revokeAll.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('database'));
    await expect(service.revokeAll(request, response as never)).resolves.toBe(false);
    await expect(service.revokeAll(request, response as never)).rejects.toThrow('database');
    expect(response.append).not.toHaveBeenCalled();
  });

  it('records activity using only the exact Admin cookie in the supplied transaction', async () => {
    const { service, authority, request } = setup();
    const tx = {} as Prisma.TransactionClient;
    const sessionId = createHash('sha256').update(token).digest('base64url');
    authority.recordActivity.mockResolvedValueOnce(true);
    await expect(service.recordActivity(tx, request)).resolves.toBe(true);
    await expect(
      service.recordActivity(tx, {
        method: 'POST',
        headers: { origin, cookie: `__Host-sid=${token}` },
      }),
    ).resolves.toBe(false);
    expect(authority.recordActivity).toHaveBeenCalledExactlyOnceWith(tx, sessionId);
  });

  it('resolves protected reads from the exact dedicated cookie in the caller transaction', async () => {
    const { service, authority, request } = setup();
    const tx = {} as Prisma.TransactionClient;
    const required = ['admin.accounts.read'] as const;
    const sessionId = createHash('sha256').update(token).digest('base64url');
    const principal = { userId: 'owner', sessionId };
    authority.resolve.mockResolvedValue(principal);
    for (const method of ['GET', 'HEAD']) {
      const headers = { cookie: request.headers.cookie };
      await expect(
        service.resolveReadPrincipal(tx, { method, headers }, required, 'skip-locked'),
      ).resolves.toEqual(principal);
    }
    expect(authority.resolve.mock.calls).toEqual([
      [tx, sessionId, required, 'skip-locked'],
      [tx, sessionId, required, 'skip-locked'],
    ]);
  });

  it('denies untrusted reads before looking up a session', async () => {
    const { service, authority, request } = setup();
    const tx = {} as Prisma.TransactionClient;
    const cookie = request.headers.cookie;
    for (const input of [
      request,
      { method: 'GET', headers: { cookie, origin: 'https://app.example.test' } },
      { method: 'GET', headers: { cookie, 'sec-fetch-site': 'cross-site' } },
      { method: 'GET', headers: { cookie: `__Host-sid=${token}` } },
      { method: 'GET', headers: { cookie: `${cookie}; ${cookie}` } },
    ]) {
      await expect(
        service.resolveReadPrincipal(tx, input, ['admin.console.read']),
      ).resolves.toBeNull();
    }
    expect(authority.resolve).not.toHaveBeenCalled();
  });

  it('authenticates a trusted browser POST with the supplied transaction and permissions', async () => {
    const { service, authority, request } = setup();
    const tx = {} as Prisma.TransactionClient;
    const sessionId = createHash('sha256').update(token).digest('base64url');
    const principal = { userId: 'owner', sessionId };
    const required = ['admin.accounts.manage', 'admin.roles.assign'] as const;
    authority.resolve.mockResolvedValueOnce(principal);

    await expect(service.resolvePostPrincipal(tx, request, required)).resolves.toEqual(principal);
    expect(authority.resolve).toHaveBeenCalledExactlyOnceWith(tx, sessionId, required);
  });

  it('does not look up a browser POST principal without one canonical Admin cookie', async () => {
    const { service, authority, request } = setup();
    const tx = {} as Prisma.TransactionClient;
    for (const cookie of [
      undefined,
      '__Host-admin-sid=malformed',
      `__Host-sid=${token}`,
      `${request.headers.cookie}; ${request.headers.cookie}`,
    ]) {
      await expect(
        service.resolvePostPrincipal(tx, { method: 'POST', headers: { origin, cookie } }, [
          'admin.accounts.manage',
        ]),
      ).resolves.toBeNull();
    }
    expect(authority.resolve).not.toHaveBeenCalled();
  });

  it('expires only the Admin cookie after exact-token sign-out completes', async () => {
    const { service, sessions, request, response } = setup();
    let finish!: () => void;
    const deletion = new Promise<void>((resolve) => {
      finish = resolve;
    });
    sessions.discardPersistedAdminSession.mockReturnValue(deletion);
    const signingOut = service.signOut(request, response as never);

    expect(sessions.discardPersistedAdminSession).toHaveBeenCalledExactlyOnceWith(
      createHash('sha256').update(token).digest('base64url'),
    );
    expect(response.append).not.toHaveBeenCalled();
    finish();
    await signingOut;
    expect(response.append).toHaveBeenCalledExactlyOnceWith(
      'Set-Cookie',
      '__Host-admin-sid=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict',
    );
  });

  it.each([
    undefined,
    `__Host-sid=${token}`,
    `__Host-admin-sid=${token}; __Host-admin-sid=${token}`,
  ])('clears a missing or ambiguous Admin cookie without touching storage', async (cookie) => {
    const { service, sessions, response } = setup();
    await service.signOut({ method: 'POST', headers: { origin, cookie } }, response as never);
    expect(sessions.discardPersistedAdminSession).not.toHaveBeenCalled();
    expect(response.append).toHaveBeenCalledExactlyOnceWith(
      'Set-Cookie',
      '__Host-admin-sid=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict',
    );
  });

  it('propagates sign-out storage failures before clearing the cookie', async () => {
    const { service, sessions, request, response } = setup();
    sessions.discardPersistedAdminSession.mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(service.signOut(request, response as never)).rejects.toThrow(
      'storage unavailable',
    );
    expect(response.append).not.toHaveBeenCalled();
  });

  it('issues only a secure host-only cookie and no raw token in the result', async () => {
    const { service, challenges, accounts, response, request } = setup();
    const issued = issue('pending');
    challenges.begin.mockResolvedValueOnce(issued);
    const result = await service.signIn(credentials, request, response);
    expect(result).toEqual({ mfaRequired: true });
    expect(accounts.findCredentials).toHaveBeenCalledExactlyOnceWith(credentials.email);
    expect(challenges.begin).toHaveBeenCalledWith('owner', 'password');
    const cookie = String(response.append.mock.calls[0]?.[1]);
    expect(cookie).toContain(`__Host-admin-sid=${issued.token}; Max-Age=`);
    expect(cookie).toContain('; Path=/; Secure; HttpOnly; SameSite=Strict');
    expect(cookie).not.toContain('Domain=');
    expect(cookie).not.toContain('__Host-sid=');
    const maxAge = Number(/Max-Age=(\d+)/.exec(cookie)?.[1]);
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(60);
  });

  it('rotates only after committed TOTP and never reads the ordinary cookie', async () => {
    const { service, challenges, response, request } = setup();
    const rotated = issue('verified');
    challenges.complete.mockResolvedValueOnce(rotated);
    expect(await service.complete('123456', request, response as never)).toEqual({
      mfaRequired: false,
    });
    expect(challenges.complete).toHaveBeenCalledWith(token, '123456');
    expect(response.append).toHaveBeenCalledWith(
      'Set-Cookie',
      expect.stringContaining(`__Host-admin-sid=${rotated.token};`),
    );
    response.append.mockClear();
    challenges.complete.mockResolvedValueOnce(null);
    expect(await service.complete('123456', request, response as never)).toBeNull();
    expect(response.append).not.toHaveBeenCalled();
  });

  it('rejects a malformed verified epoch and a reused token before setting a cookie', async () => {
    const { service, challenges, response, request } = setup();
    const rotated = issue('verified');
    challenges.complete.mockResolvedValueOnce({
      ...rotated,
      session: {
        ...rotated.session,
        metadata: { ...rotated.session.metadata, adminMembershipEpoch: 'bad' },
      },
    });
    await expect(service.complete('123456', request, response as never)).rejects.toThrow();
    challenges.complete.mockResolvedValueOnce({ ...rotated, token });
    await expect(service.complete('123456', request, response as never)).rejects.toThrow();
    expect(response.append).not.toHaveBeenCalled();
  });

  it('does not call proof for malformed codes or missing dedicated cookies', async () => {
    const { service, challenges, response, request } = setup();
    expect(await service.complete('invalid', request, response as never)).toBeNull();
    const ordinary = { method: 'POST', headers: { origin, cookie: `__Host-sid=${token}` } };
    expect(await service.complete('123456', ordinary, response as never)).toBeNull();
    expect(challenges.complete).not.toHaveBeenCalled();
    expect(response.append).not.toHaveBeenCalled();
  });

  it('rejects inconsistent proof records before writing any cookie', async () => {
    const { service, challenges, response, request } = setup();
    const issued = issue('pending');
    for (const session of [
      { ...issued.session, id: 'different' },
      { ...issued.session, metadata: { purpose: 'admin', adminMfaFlow: 'challenge-v1' } },
      { ...issued.session, expiresAt: new Date(0) },
      { ...issued.session, userId: '' },
      { ...issued.session, metadata: { ...issued.session.metadata, adminMembershipEpoch: 'bad' } },
      { ...issued.session, createdAt: new Date(Date.now() + 60_000) },
      { ...issued.session, lastActiveAt: new Date(Date.now() + 60_000) },
      { ...issued.session, createdAt: new Date(Number.NaN) },
    ]) {
      challenges.begin.mockResolvedValueOnce({ ...issued, session });
      await expect(service.signIn(credentials, request, response)).rejects.toThrow();
    }
    expect(response.append).not.toHaveBeenCalled();
  });
});
