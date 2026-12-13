import 'reflect-metadata';

import { AuthorizationModule, AuthorizationService, Policy } from '@nestjs/authorization';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountCapabilities } from '#core/accounts/public-api';
import {
  fullRelationshipReadWhere,
  trainerRelationshipReadWhere,
} from '../policies/trainer-athlete-read.policy.js';
import type { TrainerAthletesRepository } from '../repositories/trainer-athletes.repository.js';
import type { TrainerAthleteTerminationService } from '../services/trainer-athlete-termination.service.js';
import { TrainerAthletesService } from '../services/trainer-athletes.service.js';
import type { TrainerAthleteActor } from '../types/trainer-athlete.types.js';

@Policy()
class ParticipantCandidate {
  read(user: TrainerAthleteActor | null, current: AccountCapabilities) {
    return !!user && current.athlete && !current.admin;
  }
}

describe('AUTHZ02 relationship access boundary (repository doubles)', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  let service: TrainerAthletesService;
  const trainer: TrainerAthleteActor = { id: 'trainer', role: 'ATHLETE' };
  const approved = { athlete: true, trainer: true, admin: false };
  const revoked = { athlete: true, trainer: false, admin: false };
  const admin = { athlete: false, trainer: false, admin: true };
  const repository = { findById: vi.fn(), findRestrictedById: vi.fn() };
  const capabilities = { getAccountCapabilities: vi.fn() };
  const relationship = {
    id: 'relationship',
    trainerId: trainer.id,
    athleteId: 'athlete',
    status: 'ACTIVE',
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [AuthorizationModule.forRoot({ globalGuard: false })],
      providers: [ParticipantCandidate],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
    service = new TrainerAthletesService(
      repository as unknown as TrainerAthletesRepository,
      {} as TrainerAthleteTerminationService,
      capabilities,
    );
  });

  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterAll(async () => {
    await module?.close();
  });

  it('retains the live scoped full read for an approved Trainer with an Athlete role', async () => {
    capabilities.getAccountCapabilities.mockResolvedValue(approved);
    repository.findById.mockResolvedValue(relationship);
    expect(await authorization.can(ParticipantCandidate, 'read', trainer, approved)).toBe(true);
    await expect(service.findOne(relationship.id, trainer)).resolves.toEqual(relationship);
    expect(repository.findById).toHaveBeenCalledExactlyOnceWith(
      relationship.id,
      fullRelationshipReadWhere(trainer.id, true),
    );
    expect(repository.findRestrictedById).not.toHaveBeenCalled();
  });

  it('does not convert revoked Trainer access to a total denial or a full contact grant', async () => {
    capabilities.getAccountCapabilities.mockResolvedValue(revoked);
    repository.findById.mockResolvedValue(null);
    repository.findRestrictedById.mockResolvedValue(relationship);
    expect(await authorization.can(ParticipantCandidate, 'read', trainer, revoked)).toBe(true);
    await expect(service.findOne(relationship.id, trainer)).resolves.toEqual(relationship);
    expect(repository.findById).toHaveBeenCalledExactlyOnceWith(
      relationship.id,
      fullRelationshipReadWhere(trainer.id, false),
    );
    expect(repository.findRestrictedById).toHaveBeenCalledExactlyOnceWith(
      relationship.id,
      trainerRelationshipReadWhere(trainer.id),
    );
  });

  it('keeps foreign and missing resources indistinguishable after a capability grant', async () => {
    capabilities.getAccountCapabilities.mockResolvedValue(approved);
    repository.findById.mockResolvedValue(null);
    repository.findRestrictedById.mockResolvedValue(null);
    expect(await authorization.can(ParticipantCandidate, 'read', trainer, approved)).toBe(true);
    for (const id of ['foreign', 'missing']) {
      await expect(service.findOne(id, trainer)).rejects.toThrow(NotFoundException);
    }
    expect(repository.findById).toHaveBeenCalledTimes(2);
    expect(repository.findRestrictedById).toHaveBeenCalledTimes(2);
  });

  it('retains denial before lookup for an Admin or ineligible current account', async () => {
    capabilities.getAccountCapabilities.mockResolvedValue(admin);
    expect(await authorization.can(ParticipantCandidate, 'read', trainer, admin)).toBe(false);
    await expect(service.findOne(relationship.id, trainer)).rejects.toThrow(ForbiddenException);
    expect(repository.findById).not.toHaveBeenCalled();
    expect(repository.findRestrictedById).not.toHaveBeenCalled();
  });
});
