import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { TrainingProgramsModule } from '#core/training-programs/training-programs.module';
import { TrainingProgramsController } from '../controllers/training-programs.controller.js';
import { TrainingProgramVersionsController } from '../controllers/training-program-versions.controller.js';
import { TrainerTrainingProgramsApiModule } from '../trainer-training-programs-api.module.js';
import {
  TrainerProgramAuthorizationPolicy,
  authorizeTrainerProgram,
} from '../policies/trainer-program-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const revision = 'a'.repeat(64);

function fixture(authorization: AuthorizationService) {
  const methods = [
    'create',
    'findMany',
    'findOne',
    'archive',
    'findVersions',
    'findPublishedVersions',
    'createNextDraft',
    'findVersion',
    'updateDraftVersion',
    'findDraftContent',
    'saveDraftContent',
    'publishVersion',
    'publishReviewedVersion',
  ] as const;
  const service = Object.fromEntries(methods.map((method) => [method, vi.fn()])) as Record<
    (typeof methods)[number],
    ReturnType<typeof vi.fn>
  >;
  const programs = new TrainingProgramsController(service as never, authorization);
  const versions = new TrainingProgramVersionsController(service as never, authorization);
  const calls = (principal: HttpAuthorizationPrincipal | null) => [
    () => programs.create(principal, { title: 'Program' }),
    () => programs.findMany(principal, { page: 1, limit: 10 }),
    () => programs.findOne(id, principal),
    () => programs.archive(id, principal),
    () => versions.findVersions(id, principal),
    () => versions.findPublishedVersions(id, principal, { limit: 10 }),
    () => versions.createNextDraft(id, principal),
    () => versions.findVersion(id, id, principal),
    () => versions.updateDraftVersion(id, id, principal, { title: 'Draft' }),
    () => versions.findDraftContent(id, id, principal),
    () =>
      versions.saveDraftContent(id, id, principal, {
        expectedRevision: revision,
        changes: [{ kind: 'metadata', values: { title: 'Draft' } }],
      }),
    () => versions.publishVersion(id, id, principal),
    () => versions.publishReviewedVersion(id, id, principal, { expectedRevision: revision }),
  ];
  return { methods, service, calls };
}

describe('Trainer program/version authorization batch', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [TrainerProgramAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it('registers the local policy without changing the core or global guard', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, TrainerTrainingProgramsApiModule)).toEqual([
      TrainingProgramsModule,
      ApiAuthorizationModule,
    ]);
    expect(
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, TrainerTrainingProgramsApiModule),
    ).toEqual([TrainerProgramAuthorizationPolicy]);
  });

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'admits ordinary %s without granting trainer capability',
    async (role) => {
      const principal = { realm: 'ordinary', id, role } as const;
      await expect(authorizeTrainerProgram(authorization, principal)).resolves.toEqual({
        id,
        role,
      });
      const { methods, service, calls } = fixture(authorization);
      for (const [index, call] of calls(principal).entries()) {
        await call();
        expect(service[methods[index]!]).toHaveBeenCalledOnce();
      }
    },
  );

  it('rejects invalid realms before all 13 service calls', async () => {
    const { service, calls } = fixture(authorization);
    for (const principal of [
      null,
      { realm: 'admin', id, role: 'ADMIN', assurance: 'totp' } as const,
    ]) {
      expect(
        await authorization.can(TrainerProgramAuthorizationPolicy, 'managePrograms', principal),
      ).toBe(false);
      for (const call of calls(principal))
        await expect(call()).rejects.toThrow('Only active trainers can manage training programs');
    }
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
  });

  it('awaits policy before every service call and fails closed on policy rejection', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { service, calls } = fixture({ authorize } as never);
    const principal = { realm: 'ordinary', id, role: 'TRAINER' } as const;
    for (const call of calls(principal)) await expect(call()).rejects.toThrow('denied');
    expect(authorize).toHaveBeenCalledTimes(13);
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
    for (const args of authorize.mock.calls)
      expect(args).toEqual([TrainerProgramAuthorizationPolicy, 'requireManagePrograms', principal]);
  });
});
