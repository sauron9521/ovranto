import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { AuthenticationRegistry } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';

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
  const context = {
    getType: () => 'http',
    getClass: () => class Example {},
    getHandler: () => () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ headers: {}, method: 'GET' }) }),
  } as unknown as ExecutionContext;
  return { provider, users, sessions, reflector, registry, context, membershipShadow };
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
});
