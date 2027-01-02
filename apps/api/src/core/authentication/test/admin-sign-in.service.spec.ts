import { UnauthorizedException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMembershipShadowService } from '../services/admin-membership-shadow.service.js';
import { AdminSignInService } from '../services/admin-sign-in.service.js';
import type { CredentialsService } from '../services/credentials.service.js';
import type { AdminCookieAuthService } from '../services/admin-cookie-auth.service.js';
import type { Response } from 'express';

describe('AdminSignInService', () => {
  const credentialsService = { verify: vi.fn() };
  const adminCookieAuth = { signInWithPassword: vi.fn() };
  const membershipShadow = { observe: vi.fn() };
  const adminRequest = { headers: {}, method: 'POST' };
  const adminResponse = { append: vi.fn() } as unknown as Response;
  const service = new AdminSignInService(
    credentialsService as unknown as CredentialsService,
    adminCookieAuth as unknown as AdminCookieAuthService,
    membershipShadow as unknown as AdminMembershipShadowService,
  );
  beforeEach(() => vi.resetAllMocks());
  describe('adminSignIn', () => {
    const input = { email: 'admin@example.test', password: 'StrongPassword123!' };

    it('marks only an authenticated ADMIN session and preserves the MFA challenge', async () => {
      credentialsService.verify.mockResolvedValue({
        id: 'operator-id',
        email: input.email,
        role: 'ADMIN',
      });
      adminCookieAuth.signInWithPassword.mockResolvedValue({ session: { mfa: 'pending' } });
      await expect(service.signIn(input, adminRequest, adminResponse)).resolves.toEqual({
        mfaRequired: true,
      });
      expect(membershipShadow.observe).toHaveBeenCalledExactlyOnceWith('sign_in', 'operator-id');
      expect(adminCookieAuth.signInWithPassword).toHaveBeenCalledExactlyOnceWith(
        'operator-id',
        input.password,
        adminRequest,
        adminResponse,
      );
    });

    it('refuses unknown credentials and non-admin roles identically without issuing a session', async () => {
      for (const principal of [
        null,
        { id: 'athlete', role: 'ATHLETE' },
        { id: 'trainer', role: 'TRAINER' },
      ]) {
        credentialsService.verify.mockResolvedValueOnce(principal);
        await expect(service.signIn(input, adminRequest, adminResponse)).rejects.toThrow(
          UnauthorizedException,
        );
      }
      expect(adminCookieAuth.signInWithPassword).not.toHaveBeenCalled();
      expect(membershipShadow.observe.mock.calls).toEqual([
        ['sign_in', 'athlete'],
        ['sign_in', 'trainer'],
      ]);
    });
  });

  it('propagates cookie issuance failure and does not claim successful login', async () => {
    credentialsService.verify.mockResolvedValue({ id: 'operator-id', role: 'ADMIN' });
    const failure = new Error('Session storage unavailable');
    adminCookieAuth.signInWithPassword.mockRejectedValue(failure);
    await expect(
      service.signIn(
        { email: 'admin@example.test', password: 'StrongPassword123!' },
        adminRequest,
        adminResponse,
      ),
    ).rejects.toBe(failure);
  });
});
