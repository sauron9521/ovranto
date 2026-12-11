import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AssignmentCompletionAuthorizationPolicy } from '../policies/assignment-completion-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';

describe('Assignment completion realm admission', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [AssignmentCompletionAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'admits ordinary %s without granting assignment access',
    async (role) => {
      const principal = { realm: 'ordinary', id, role } as const;
      await expect(
        authorization.authorize(
          AssignmentCompletionAuthorizationPolicy,
          'requireCompletePersonalAssignment',
          principal,
        ),
      ).resolves.toBeUndefined();
    },
  );

  it('rejects guest and Admin with the existing participant message', async () => {
    for (const principal of [
      null,
      { realm: 'admin', id, role: 'ADMIN', assurance: 'totp' } as const,
    ]) {
      expect(
        await authorization.can(
          AssignmentCompletionAuthorizationPolicy,
          'completePersonalAssignment',
          principal,
        ),
      ).toBe(false);
      await expect(
        authorization.authorize(
          AssignmentCompletionAuthorizationPolicy,
          'requireCompletePersonalAssignment',
          principal,
        ),
      ).rejects.toThrow('Only active participants can access program assignments');
    }
  });
});
