import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { BodyMeasurementOwnerAuthorizationPolicy } from '../policies/body-measurement-owner-authorization.policy.js';

describe('Body measurement authenticated owner admission', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [BodyMeasurementOwnerAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it('accepts a minimal authenticated owner identity without granting resource access', async () => {
    const owner = Object.freeze({ id: 'f09d7567-626e-45d8-99f1-829ce4204fbd' });
    await expect(
      authorization.authorize(
        BodyMeasurementOwnerAuthorizationPolicy,
        'requireAccessOwnMeasurements',
        owner,
      ),
    ).resolves.toBeUndefined();
  });

  it.each([null, { id: '' }, { id: 'not-a-uuid' }])('denies invalid identity %j', async (owner) => {
    expect(
      await authorization.can(
        BodyMeasurementOwnerAuthorizationPolicy,
        'accessOwnMeasurements',
        owner,
      ),
    ).toBe(false);
    await expect(
      authorization.authorize(
        BodyMeasurementOwnerAuthorizationPolicy,
        'requireAccessOwnMeasurements',
        owner,
      ),
    ).rejects.toThrow('Insufficient permissions');
  });
});
