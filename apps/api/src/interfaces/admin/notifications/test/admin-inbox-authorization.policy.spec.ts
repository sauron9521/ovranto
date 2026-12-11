import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { isAdminReviewOperator } from '#core/notifications/public-api';
import { AdminInboxAuthorizationPolicy } from '../policies/admin-inbox-authorization.policy.js';

const operator = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const other = 'c09d7567-626e-45d8-99f1-829ce4204fbd';
const principal = (id: string): HttpAuthorizationPrincipal => ({
  realm: 'admin',
  id,
  role: 'ADMIN',
  assurance: 'totp',
});

describe('Admin inbox read and mark-read authorization', () => {
  let module: TestingModule;
  let service: AuthorizationService;
  const config = new ConfigService();

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [AdminInboxAuthorizationPolicy, { provide: ConfigService, useValue: config }],
    }).compile();
    await module.init();
    service = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each([operator, '', operator + ',invalid', operator + ',' + operator, operator.toUpperCase()])(
    'matches the existing repository permission for %s',
    async (value) => {
      config.set('SUPERADMIN_USER_IDS', value);
      for (const id of [operator, other]) {
        expect(await service.can(AdminInboxAuthorizationPolicy, 'readInbox', principal(id))).toBe(
          isAdminReviewOperator(value, id),
        );
        expect(await service.can(AdminInboxAuthorizationPolicy, 'markRead', principal(id))).toBe(
          isAdminReviewOperator(value, id),
        );
      }
    },
  );

  it('denies guests and ordinary identities even when allowlisted', async () => {
    config.set('SUPERADMIN_USER_IDS', operator);
    for (const actor of [
      null,
      { realm: 'ordinary', id: operator, role: 'ATHLETE' } as const,
      { realm: 'ordinary', id: operator, role: 'TRAINER' } as const,
    ]) {
      expect(await service.can(AdminInboxAuthorizationPolicy, 'readInbox', actor)).toBe(false);
      expect(await service.can(AdminInboxAuthorizationPolicy, 'markRead', actor)).toBe(false);
    }
  });

  it('checks changed permission on the existing principal and preserves the denial message', async () => {
    const actor = principal(operator);
    config.set('SUPERADMIN_USER_IDS', operator);
    await expect(
      service.authorize(AdminInboxAuthorizationPolicy, 'requireReadInbox', actor),
    ).resolves.toBeUndefined();
    await expect(
      service.authorize(AdminInboxAuthorizationPolicy, 'requireMarkRead', actor),
    ).resolves.toBeUndefined();
    config.set('SUPERADMIN_USER_IDS', other);
    await expect(
      service.authorize(AdminInboxAuthorizationPolicy, 'requireReadInbox', actor),
    ).rejects.toThrow('Insufficient administrative permissions');
    await expect(
      service.authorize(AdminInboxAuthorizationPolicy, 'requireMarkRead', actor),
    ).rejects.toThrow('Insufficient administrative permissions');
  });
});
