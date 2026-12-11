import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { AuthenticationRegistry } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';

import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { readHttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import type { UsersAuthFacade } from '#core/accounts/public-api';
import type { AdminCookieAuthService } from '../services/admin-cookie-auth.service.js';
import type { AdminMembershipShadowService } from '../services/admin-membership-shadow.service.js';
import { AdminSessionAuth } from '../providers/admin-session-auth.provider.js';

function setup() {
  const users = { findUserById: vi.fn() };
  const sessions = { tokenFrom: vi.fn(), validate: vi.fn(), discard: vi.fn() };
  const cookies = {
    validateAdminSession: sessions.validate,
    discardAdminSession: sessions.discard,
  };
  const reflector = { getAllAndOverride: vi.fn() };
  const registry = { registerProvider: vi.fn() };
  const membershipShadow = { observe: vi.fn() };
  const provider = new AdminSessionAuth(
    users as unknown as UsersAuthFacade,
    cookies as unknown as AdminCookieAuthService,
    reflector as unknown as Reflector,
    registry as unknown as AuthenticationRegistry,
    membershipShadow as unknown as AdminMembershipShadowService,
  );
  const request: {
    headers: Record<string, string>;
    method: string;
    user?: unknown;
    session?: unknown;
  } = { headers: {}, method: 'GET' };
  @AdminCookieRoute()
  class Example {}
  const context = {
    getType: () => 'http',
    getClass: () => Example,
    getHandler: () => () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { provider, users, sessions, reflector, registry, context, membershipShadow, request };
}

describe('AdminSessionAuth', () => {
  it('registers after standard cookie and JWT providers and refuses ordinary routes completely', async () => {
    const { provider, sessions, reflector, registry, context, membershipShadow } = setup();
    expect(registry.registerProvider).toHaveBeenCalledExactlyOnceWith(provider, { order: 2 });
    reflector.getAllAndOverride.mockReturnValue(false);
    await expect(provider.authenticate(context)).resolves.toBeNull();
    expect(sessions.validate).not.toHaveBeenCalled();
    expect(sessions.tokenFrom).not.toHaveBeenCalled();
    expect(membershipShadow.observe).not.toHaveBeenCalled();
  });

  it('validates only admin-purpose records on marked Admin routes', async () => {
    const { provider, sessions, reflector, users, context, membershipShadow } = setup();
    reflector.getAllAndOverride.mockReturnValue(true);
    const session = { id: 'id', userId: 'user', mfa: undefined, metadata: { purpose: 'admin' } };
    sessions.validate.mockResolvedValue(session);
    const principal = { id: 'user', role: 'ADMIN' };
    users.findUserById.mockResolvedValue(principal);
    await expect(provider.authenticate(context)).resolves.toMatchObject({
      user: principal,
      session,
    });
    expect(users.findUserById).toHaveBeenCalledExactlyOnceWith('user');
    expect(membershipShadow.observe).toHaveBeenCalledExactlyOnceWith('session', 'user');

    sessions.validate.mockResolvedValue({ ...session, metadata: {} });
    users.findUserById.mockClear();
    membershipShadow.observe.mockClear();
    await expect(provider.authenticate(context)).resolves.toBeNull();
    expect(users.findUserById).not.toHaveBeenCalled();
    expect(membershipShadow.observe).not.toHaveBeenCalled();
  });

  it('discards only the resolved Admin session when its owner is missing', async () => {
    const { provider, sessions, reflector, users, context, membershipShadow } = setup();
    reflector.getAllAndOverride.mockReturnValue(true);
    sessions.validate.mockResolvedValue({
      id: 'id',
      userId: 'user',
      metadata: { purpose: 'admin' },
    });
    users.findUserById.mockResolvedValue(null);
    await expect(provider.authenticate(context)).resolves.toBeNull();
    expect(sessions.discard).toHaveBeenCalledExactlyOnceWith('id', 'user');
    expect(membershipShadow.observe).not.toHaveBeenCalled();
  });

  it('preserves legacy role denial in the route guard without deleting the session', async () => {
    const { provider, sessions, reflector, users, context } = setup();
    reflector.getAllAndOverride.mockReturnValue(true);
    const session = { id: 'id', userId: 'user', metadata: { purpose: 'admin' } };
    const principal = { id: 'user', role: 'ATHLETE' };
    sessions.validate.mockResolvedValue(session);
    users.findUserById.mockResolvedValue(principal);
    await expect(provider.authenticate(context)).resolves.toMatchObject({
      user: principal,
      session,
    });
    expect(sessions.discard).not.toHaveBeenCalled();
  });

  it('refuses verified MFA if the role changes after the scoped session read', async () => {
    const { provider, sessions, reflector, users, context } = setup();
    reflector.getAllAndOverride.mockReturnValue(true);
    sessions.validate.mockResolvedValue({
      id: 'id',
      userId: 'user',
      metadata: { purpose: 'admin', adminMfaFlow: 'challenge-v1', adminMfaMethod: 'totp' },
      mfa: 'verified',
    });
    users.findUserById.mockResolvedValue({ id: 'user', role: 'ATHLETE' });
    await expect(provider.authenticate(context)).resolves.toBeNull();
    expect(sessions.discard).not.toHaveBeenCalled();
  });

  it('never authenticates recovery grants on existing Admin routes', async () => {
    const { provider, sessions, reflector, users, context } = setup();
    reflector.getAllAndOverride.mockReturnValue(true);
    sessions.validate.mockResolvedValue({
      id: 'id',
      userId: 'user',
      mfa: 'verified',
      metadata: {
        purpose: 'admin',
        adminMfaFlow: 'challenge-v1',
        adminMfaMethod: 'recovery',
        adminRecoveryFence: new Date().toISOString(),
      },
    });
    await expect(provider.authenticate(context)).resolves.toBeNull();
    expect(users.findUserById).not.toHaveBeenCalled();
  });

  it.each(['invalid', '', null, true, 'pending'])(
    'rejects malformed persisted MFA state (%s)',
    async (mfa) => {
      const { provider, sessions, reflector, users, context } = setup();
      reflector.getAllAndOverride.mockReturnValue(true);
      sessions.validate.mockResolvedValue({ userId: 'user', metadata: { purpose: 'admin' }, mfa });
      await expect(provider.authenticate(context)).resolves.toBeNull();
      expect(users.findUserById).not.toHaveBeenCalled();
    },
  );

  it.each(['legacy-password', 'totp'] as const)(
    'projects exact validated %s cookie provenance only',
    async (assurance) => {
      const { provider, sessions, reflector, users, context, request } = setup();
      const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
      const user = { id, role: 'ADMIN', email: 'private@example.invalid' };
      const session = {
        id: 'session-secret-hash',
        userId: id,
        metadata:
          assurance === 'totp'
            ? { purpose: 'admin', adminMfaFlow: 'challenge-v1', adminMfaMethod: 'totp' }
            : { purpose: 'admin' },
        mfa: assurance === 'totp' ? 'verified' : undefined,
      };
      reflector.getAllAndOverride.mockReturnValue(true);
      sessions.validate.mockResolvedValue(session);
      users.findUserById.mockResolvedValue(user);
      // Route and identical fields alone are insufficient.
      request.user = user;
      request.session = session;
      expect(readHttpAuthorizationPrincipal(context)).toBeNull();

      const result = await provider.authenticate(context);
      expect(result).toMatchObject({ user, session });
      const principal = readHttpAuthorizationPrincipal(context);
      expect(principal).toEqual({ realm: 'admin', id, role: 'ADMIN', assurance });
      expect(Object.isFrozen(principal)).toBe(true);
      // Copying the returned session or identity, changing metadata, or using a
      // different request cannot carry provider evidence.
      request.session = { ...session };
      expect(readHttpAuthorizationPrincipal(context)).toBeNull();
      request.session = session;
      request.user = { ...user };
      expect(readHttpAuthorizationPrincipal(context)).toBeNull();
      request.user = user;
      session.metadata.adminMfaMethod = 'recovery';
      expect(readHttpAuthorizationPrincipal(context)).toBeNull();
      const other = { ...context, switchToHttp: () => ({ getRequest: () => ({ ...request }) }) };
      expect(readHttpAuthorizationPrincipal(other as unknown as ExecutionContext)).toBeNull();
      sessions.validate.mockResolvedValue(null);
      await expect(provider.authenticate(context)).resolves.toBeNull();
      expect(readHttpAuthorizationPrincipal(context)).toBeNull();
    },
  );

  it('cannot turn a demoted password-only identity into an Admin principal', async () => {
    const { provider, sessions, reflector, users, context, request } = setup();
    const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
    reflector.getAllAndOverride.mockReturnValue(true);
    const user = { id, role: 'ATHLETE' };
    const session = { id: 'session', userId: id, metadata: { purpose: 'admin' } };
    sessions.validate.mockResolvedValue(session);
    users.findUserById.mockResolvedValue(user);
    expect(await provider.authenticate(context)).toMatchObject({ user, session });
    request.user = user;
    request.session = session;
    expect(readHttpAuthorizationPrincipal(context)).toBeNull();
  });
});
