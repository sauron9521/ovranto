import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { AdminSessionAuthorizationPolicy } from '../policies/admin-session-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

describe('Admin session self-service authorization', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [AdminSessionAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each(['legacy-password', 'totp'] as const)(
    'preserves already verified %s session self-service without operator membership',
    async (assurance) => {
      const principal = Object.freeze({ id, realm: 'admin', role: 'ADMIN', assurance } as const);
      expect(
        await authorization.can(AdminSessionAuthorizationPolicy, 'accessOwnSession', principal),
      ).toBe(true);
      expect(
        await authorization.can(AdminSessionAuthorizationPolicy, 'requireOwnSession', principal),
      ).toBe(true);
    },
  );

  it('rejects guests and ordinary identities without deriving authority from ID', async () => {
    const principals: (HttpAuthorizationPrincipal | null)[] = [
      null,
      { id, realm: 'ordinary', role: 'ATHLETE' },
      { id, realm: 'ordinary', role: 'TRAINER' },
    ];
    for (const principal of principals) {
      expect(
        await authorization.can(AdminSessionAuthorizationPolicy, 'accessOwnSession', principal),
      ).toBe(false);
      await expect(
        authorization.can(AdminSessionAuthorizationPolicy, 'requireOwnSession', principal),
      ).rejects.toThrow('Administrative session required');
    }
  });

  it('rejects unsupported assurance and role combinations', async () => {
    for (const raw of [
      { id, realm: 'admin', role: 'ADMIN', assurance: 'recovery' },
      { id, realm: 'admin', role: 'ADMIN', assurance: 'pending' },
      { id, realm: 'admin', role: 'ADMIN' },
      { id, realm: 'admin', role: 'ATHLETE', assurance: 'totp' },
    ]) {
      const principal = raw as HttpAuthorizationPrincipal;
      expect(
        await authorization.can(AdminSessionAuthorizationPolicy, 'accessOwnSession', principal),
      ).toBe(false);
    }
  });
});
