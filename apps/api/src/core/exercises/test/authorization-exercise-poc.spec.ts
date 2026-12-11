import 'reflect-metadata';

import { AuthorizationModule, AuthorizationService, Policy } from '@nestjs/authorization';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountCapabilities } from '#core/accounts/public-api';
import type { ExerciseSource } from '#prisma/client';
import {
  assertCanManageExercise,
  buildExerciseVisibilityWhere,
  resolveExerciseSource,
} from '../policies/exercise-access.policy.js';
import type { ExercisesRepository } from '../repositories/exercises.repository.js';
import { ExercisesService } from '../services/exercises.service.js';
import type { ExerciseActor, ExerciseCreationScope } from '../types/exercise.types.js';

@Policy()
class ExerciseCandidate {
  create(actor: ExerciseActor | null, current: AccountCapabilities, scope?: ExerciseCreationScope) {
    if (!actor) return false;
    try {
      resolveExerciseSource(actor, current, scope);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  // A service check can retain domain-specific 404/403 by propagating
  // the canonical exception; a false boolean alone cannot encode both.
  manage(
    actor: ExerciseActor | null,
    exercise: { source: ExerciseSource; createdById: string | null },
  ) {
    if (!actor) return false;
    assertCanManageExercise(actor, exercise);
    return true;
  }
}

describe('AUTHZ02 exercise policy and scoped lookup parity (repository doubles)', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  let service: ExercisesService;
  const athlete: ExerciseActor = { id: 'athlete', role: 'ATHLETE' };
  const admin: ExerciseActor = { id: 'admin', role: 'ADMIN' };
  const approved = { athlete: true, trainer: true, admin: false };
  const revoked = { athlete: true, trainer: false, admin: false };
  const adminCapabilities = { athlete: false, trainer: false, admin: true };
  const access = { activeAthleteIds: ['client'], activeTrainerIds: ['coach'] };
  const repository = { findById: vi.fn() };
  const capabilities = {
    getAccountCapabilities: vi.fn(),
    getAccountCapabilitiesForWrite: vi.fn(),
    hasTrainerCapability: vi.fn(),
  };
  const own = { source: 'ATHLETE_CUSTOM' as const, createdById: athlete.id };
  const foreign = { source: 'ATHLETE_CUSTOM' as const, createdById: 'other' };
  const global = { source: 'GLOBAL' as const, createdById: null };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [AuthorizationModule.forRoot({ globalGuard: false })],
      providers: [ExerciseCandidate],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
    service = new ExercisesService(repository as unknown as ExercisesRepository, capabilities);
  });

  beforeEach(() => vi.resetAllMocks());

  afterAll(async () => {
    await module?.close();
  });

  it('keeps explicit Trainer scope dependent on current approval, not the role', async () => {
    expect(await authorization.can(ExerciseCandidate, 'create', athlete, approved, 'TRAINER')).toBe(
      true,
    );
    expect(await authorization.can(ExerciseCandidate, 'create', athlete, revoked, 'TRAINER')).toBe(
      false,
    );
    expect(await authorization.can(ExerciseCandidate, 'create', athlete, revoked, 'ATHLETE')).toBe(
      true,
    );
    expect(
      await authorization.can(ExerciseCandidate, 'create', admin, adminCapabilities, 'ATHLETE'),
    ).toBe(false);
    expect(await authorization.can(ExerciseCandidate, 'create', null, approved, 'ATHLETE')).toBe(
      false,
    );
  });

  it('propagates exact resource-specific denial instead of replacing every denial with 403', async () => {
    await expect(
      authorization.authorize(ExerciseCandidate, 'manage', athlete, own),
    ).resolves.toBeUndefined();
    await expect(
      authorization.authorize(ExerciseCandidate, 'manage', athlete, foreign),
    ).rejects.toThrow(NotFoundException);
    await expect(
      authorization.authorize(ExerciseCandidate, 'manage', admin, foreign),
    ).rejects.toThrow(NotFoundException);
    await expect(
      authorization.authorize(ExerciseCandidate, 'manage', athlete, global),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      authorization.authorize(ExerciseCandidate, 'manage', admin, global),
    ).resolves.toBeUndefined();
  });

  it.each([null, admin, athlete])(
    'keeps canonical visibility and archive SQL predicates for %j',
    async (actor) => {
      repository.findById.mockResolvedValue(null);
      await expect(service.findOne('private-or-missing', actor, access)).rejects.toThrow(
        NotFoundException,
      );
      expect(repository.findById).toHaveBeenCalledExactlyOnceWith('private-or-missing', {
        AND: [buildExerciseVisibilityWhere(actor, access), { isArchived: false }],
      });
      if (!actor || actor.role === 'ADMIN') {
        expect(buildExerciseVisibilityWhere(actor, access)).toEqual({ source: 'GLOBAL' });
      } else {
        expect(buildExerciseVisibilityWhere(actor, access)).toMatchObject({
          OR: expect.arrayContaining([
            expect.objectContaining({
              source: 'ATHLETE_CUSTOM',
              trainerAccesses: { some: expect.objectContaining({ revokedAt: null }) },
            }),
          ]),
        });
      }
    },
  );
});
