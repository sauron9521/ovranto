import { createHash } from 'node:crypto';
import {
  AuthenticationEvents,
  AuthenticationStorage,
  MfaService,
  type SessionRecord,
} from '@nestjs/authentication';
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { AdminAuthenticationEvents } from '../services/admin-authentication-events.service.js';
import { AdminCookieAuthService } from '../services/admin-cookie-auth.service.js';

const adminToken = 'a'.repeat(43);
const ordinaryToken = 'b'.repeat(43);
const clearedCookie = '__Host-admin-sid=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax';

const now = new Date('2026-11-22T12:00:00Z');
const record: SessionRecord = {
  id: 'admin-session-id',
  userId: 'admin-id',
  createdAt: now,
  expiresAt: new Date(now.getTime() + 8 * 60 * 60 * 1000),
  lastActiveAt: now,
  mfa: 'pending',
  metadata: { purpose: 'admin' },
};

function setup() {
  const mfa = { isEnrolled: vi.fn(), verifyTotp: vi.fn(), verifyRecoveryCode: vi.fn() };
  const events = new AdminAuthenticationEvents();
  const published = vi.spyOn(events, 'publish');
  const store = { discardAdminSession: vi.fn() };
  const challengeService = { complete: vi.fn(), hasConfirmedFactor: vi.fn(), begin: vi.fn() };
  const mfaSessions = { read: vi.fn(), discard: vi.fn().mockResolvedValue(false) };
  const config = {
    get: (key: string) => (key === 'ADMIN_APP_URL' ? 'https://admin.example.test' : undefined),
    getOrThrow: () => 'https://app.example.test',
  };
  const service = new AdminCookieAuthService(
    {} as AuthenticationStorage,
    mfa as unknown as MfaService,
    new AuthenticationEvents(),
    config as never,
    challengeService as never,
    mfaSessions as never,
    store as never,
    events,
  );
  const request: Pick<Request, 'headers' | 'method'> = {
    headers: { cookie: `__Host-sid=${ordinaryToken}; __Host-admin-sid=${adminToken}` },
    method: 'POST',
  };
  const response = { append: vi.fn() };
  return {
    service,
    mfa,
    events: published,
    request,
    response,
    challengeService,
    mfaSessions,
    store,
  };
}

describe('separate Admin cookie realm', () => {
  it('issues only __Host-admin-sid with strict 8h/15m session policy and separate origin', async () => {
    const { service, mfa, events, request, response } = setup();
    request.headers.cookie = `__Host-admin-sid=${ordinaryToken}`;
    const validate = vi.spyOn(service.sessions, 'validate').mockResolvedValue({
      ...record,
      metadata: undefined,
    });
    mfa.isEnrolled.mockResolvedValue(true);
    const create = vi.spyOn(service.sessions, 'create').mockResolvedValue({
      session: record,
      token: 'raw-admin-token',
      cookie: '__Host-admin-sid=raw-admin-token; Max-Age=600; Secure; HttpOnly',
    });

    const issued = await service.signIn('admin-id', request, response as never);
    expect(validate).toHaveBeenCalledExactlyOnceWith(ordinaryToken);
    expect(create).toHaveBeenCalledExactlyOnceWith('admin-id', {
      mfa: 'pending',
      metadata: { purpose: 'admin' },
      replacing: undefined,
    });
    expect(issued.session.mfa).toBe('pending');
    expect(response.append).toHaveBeenCalledExactlyOnceWith('Set-Cookie', issued.cookie);
    expect(issued.cookie).not.toContain('__Host-sid=');
    expect(events).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sign-in', userId: 'admin-id' }),
    );
  });

  it('refuses cross-origin sign-in before touching or issuing a session', async () => {
    const { service, mfa, request, response } = setup();
    request.headers.origin = 'https://foreign.example.test';
    const create = vi.spyOn(service.sessions, 'create');
    await expect(service.signIn('admin-id', request, response as never)).rejects.toThrow(
      ForbiddenException,
    );
    expect(create).not.toHaveBeenCalled();
    expect(mfa.isEnrolled).not.toHaveBeenCalled();
  });

  it('issues only a scoped pending cookie for a confirmed factor, never a password-only session', async () => {
    const { service, challengeService, request, response } = setup();
    request.headers.origin = 'https://admin.example.test';
    challengeService.hasConfirmedFactor.mockResolvedValue(true);
    const issued = { session: record, token: adminToken, cookie: '__Host-admin-sid=' + adminToken };
    challengeService.begin.mockResolvedValueOnce(issued).mockResolvedValueOnce(null);
    const legacy = vi.spyOn(service.sessions, 'create');
    await expect(
      service.signInWithPassword('admin-id', 'password', request, response as never),
    ).resolves.toBe(issued);
    expect(challengeService.begin).toHaveBeenCalledExactlyOnceWith(
      'admin-id',
      'password',
      createHash('sha256').update(adminToken).digest('base64url'),
    );
    await expect(
      service.signInWithPassword('admin-id', 'password', request, response as never),
    ).rejects.toMatchObject({ status: 401 });
    expect(legacy).not.toHaveBeenCalled();
    expect(response.append).toHaveBeenCalledExactlyOnceWith('Set-Cookie', issued.cookie);
  });

  it('requires exact Origin, canonical single Admin cookie and TOTP-only proof', async () => {
    const { service, challengeService, request, response } = setup();
    challengeService.hasConfirmedFactor.mockResolvedValue(true);
    await expect(
      service.signInWithPassword('admin-id', 'password', request, response as never),
    ).rejects.toThrow(ForbiddenException);
    await expect(service.completeTotp('001234', request, response as never)).rejects.toThrow(
      ForbiddenException,
    );
    expect(challengeService.begin).not.toHaveBeenCalled();
    request.headers.origin = 'https://admin.example.test';
    for (const cookie of [
      '__Host-sid=' + ordinaryToken,
      '__Host-admin-sid=' + adminToken + '; __Host-admin-sid=' + adminToken,
      '__Host-admin-sid="' + adminToken + '"',
      '__Host-admin-sid=%61' + adminToken.slice(1),
    ]) {
      request.headers.cookie = cookie;
      await expect(service.completeTotp('001234', request, response as never)).resolves.toBeNull();
    }
    expect(challengeService.complete).not.toHaveBeenCalled();
    request.headers.cookie = '__Host-admin-sid=' + adminToken;
    challengeService.complete.mockResolvedValue({ cookie: '__Host-admin-sid=' + ordinaryToken });
    await expect(service.completeTotp('001234', request, response as never)).resolves.toEqual({
      mfaRequired: false,
    });
    expect(challengeService.complete).toHaveBeenCalledExactlyOnceWith(adminToken, {
      code: '001234',
    });
    expect(response.append).toHaveBeenCalledExactlyOnceWith(
      'Set-Cookie',
      '__Host-admin-sid=' + ordinaryToken,
    );
  });

  it('delegates exact Admin cookie proof and appends only a committed rotation', async () => {
    const { service, challengeService, request, response } = setup();
    const rotated = {
      session: { ...record, id: 'rotated', mfa: 'verified' },
      token: 'rotated-token',
      cookie: '__Host-admin-sid=rotated-token; Secure; HttpOnly',
    };
    challengeService.complete.mockResolvedValueOnce(rotated).mockResolvedValueOnce(null);
    const proof = { code: '123456' };
    expect(await service.completeMfa(request, response as never, proof)).toBe(rotated);
    expect(challengeService.complete).toHaveBeenCalledWith(adminToken, proof);
    expect(response.append).toHaveBeenCalledExactlyOnceWith('Set-Cookie', rotated.cookie);
    response.append.mockClear();
    expect(await service.completeMfa(request, response as never, proof)).toBeNull();
    expect(response.append).not.toHaveBeenCalled();
  });

  it('does not attempt a challenge without an Admin cookie', async () => {
    const { service, challengeService, request, response } = setup();
    request.headers.cookie = `__Host-sid=${ordinaryToken}`;
    expect(await service.completeMfa(request, response as never, { code: '123456' })).toBeNull();
    expect(challengeService.complete).not.toHaveBeenCalled();
  });

  it('accepts only legacy password sessions or the dedicated MFA reader', async () => {
    const { service, mfaSessions, request } = setup();
    const token = adminToken;
    const validate = vi.spyOn(service.sessions, 'validate');
    const legacy = { ...record, mfa: undefined };
    validate.mockResolvedValueOnce(legacy);
    expect(await service.validateAdminSession(request)).toEqual(legacy);
    expect(mfaSessions.read).not.toHaveBeenCalled();
    validate.mockResolvedValueOnce({ ...record, mfa: 'verified' });
    mfaSessions.read.mockResolvedValueOnce(null);
    expect(await service.validateAdminSession(request)).toBeNull();
    validate.mockResolvedValueOnce(null);
    const verified = { ...record, mfa: 'verified' };
    mfaSessions.read.mockResolvedValueOnce(verified);
    expect(await service.validateAdminSession(request)).toEqual(verified);
    expect(mfaSessions.read).toHaveBeenCalledWith(
      createHash('sha256').update(token).digest('base64url'),
    );
  });

  it('discards a scoped MFA cookie without consulting ordinary sessions', async () => {
    const { service, mfaSessions, request, response } = setup();
    mfaSessions.discard.mockResolvedValueOnce(true);
    const validate = vi.spyOn(service.sessions, 'validate');
    expect(await service.signOut(request, response as never)).toBe(true);
    expect(validate).not.toHaveBeenCalled();
    expect(response.append).toHaveBeenCalledTimes(1);
  });

  it.each([
    { code: '123456', recoveryCode: 'ABCDE-FGHIJ' },
    {},
    { code: 'invalid' },
    { recoveryCode: 'invalid' },
  ])(
    'rejects missing, ambiguous or malformed proof before reading the cookie',
    async (challenge) => {
      const { service, challengeService, request, response } = setup();
      const validate = vi.spyOn(service.sessions, 'validate');
      await expect(service.completeMfa(request, response as never, challenge)).resolves.toBeNull();
      expect(validate).not.toHaveBeenCalled();
      expect(challengeService.complete).not.toHaveBeenCalled();
      expect(response.append).not.toHaveBeenCalled();
    },
  );

  it('rejects foreign-origin and non-POST challenges before verifying a factor', async () => {
    const { service, challengeService, response } = setup();
    const validate = vi.spyOn(service.sessions, 'validate');
    for (const request of [
      { method: 'POST', headers: { origin: 'https://app.example.test' } },
      { method: 'GET', headers: {} },
    ]) {
      await expect(
        service.completeMfa(request as never, response as never, { code: '123456' }),
      ).rejects.toThrow(ForbiddenException);
    }
    expect(validate).not.toHaveBeenCalled();
    expect(challengeService.complete).not.toHaveBeenCalled();
    expect(response.append).not.toHaveBeenCalled();
  });

  it('ends only the Admin cookie with hashed token revocation, retaining normal cookies', async () => {
    const { service, request, response, events, store } = setup();
    vi.spyOn(service.sessions, 'validate').mockResolvedValue(record);
    const discard = store.discardAdminSession.mockResolvedValue(true);
    await expect(service.signOut(request, response as never)).resolves.toBe(true);
    expect(discard).toHaveBeenCalledWith(
      createHash('sha256').update(adminToken).digest('base64url'),
      record.userId,
    );
    expect(response.append).toHaveBeenCalledExactlyOnceWith(
      'Set-Cookie',
      expect.stringContaining('__Host-admin-sid='),
    );
    expect(events).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sign-out', sessionId: record.id }),
    );
  });
  it('clears only the Admin cookie but reports no sign-out when deletion loses a race', async () => {
    const { service, request, response, events, mfaSessions, store } = setup();
    vi.spyOn(service.sessions, 'validate').mockResolvedValue({ ...record, mfa: undefined });
    const discard = store.discardAdminSession.mockResolvedValue(false);
    const id = createHash('sha256').update(adminToken).digest('base64url');
    await expect(service.signOut(request, response as never)).resolves.toBe(false);
    expect(mfaSessions.discard).toHaveBeenCalledExactlyOnceWith(id);
    expect(discard).toHaveBeenCalledExactlyOnceWith(id, record.userId);
    expect(response.append).toHaveBeenCalledExactlyOnceWith('Set-Cookie', clearedCookie);
    expect(events).not.toHaveBeenCalled();
  });

  it('never discards a non-Admin record even when presented in the Admin cookie', async () => {
    const { service, request, response, events, store } = setup();
    request.headers.cookie = `__Host-admin-sid=${ordinaryToken}`;
    vi.spyOn(service.sessions, 'validate').mockResolvedValue({ ...record, metadata: undefined });
    const discard = store.discardAdminSession;
    await expect(service.signOut(request, response as never)).resolves.toBe(false);
    expect(discard).not.toHaveBeenCalled();
    expect(response.append).toHaveBeenCalledExactlyOnceWith('Set-Cookie', clearedCookie);
    expect(events).not.toHaveBeenCalled();
  });
});
