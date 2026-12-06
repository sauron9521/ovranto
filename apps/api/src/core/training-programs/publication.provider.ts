import { NotFoundException } from '@nestjs/common';

import { draftContentRevision } from './policies/draft-content-revision.js';
import {
  PublicationConflict,
  PublishProgramUseCase,
} from './application/publish-program.use-case.js';
import type { PublishProgramPort } from './application/ports/publish-program.port.js';
import { assertPublishableVersion } from './policies/assert-publication-structure.js';
import { trainerOwnedProgramWhere } from './policies/training-program-owner-read.policy.js';
import type { TrainingProgramVersionRepository } from './repositories/training-program-version.repository.js';
import type { TrainingProgramCrudService } from './services/training-program-crud.service.js';
import type { TrainingProgramVersionPayload } from './types/training-program-payload.types.js';

export const PUBLISH_PROGRAM_USE_CASE = Symbol('PUBLISH_PROGRAM_USE_CASE');

export function createPublishProgramUseCase(
  repository: TrainingProgramVersionRepository,
  crudService: TrainingProgramCrudService,
): PublishProgramUseCase<TrainingProgramVersionPayload> {
  const port: PublishProgramPort<TrainingProgramVersionPayload> = {
    async loadOwnedProgramStatus({ programId, actor }) {
      return (await crudService.findOne(programId, actor)).status;
    },
    async loadOwnedVersion({ programId, versionId, actor, expectedRevision }) {
      // Preserve the second fresh access check from the legacy findVersion path.
      await crudService.findOne(programId, actor);
      const version = await repository.findVersionById(versionId, {
        programId,
        program: trainerOwnedProgramWhere(actor.id),
      });
      if (!version) {
        throw new NotFoundException('Training program version not found');
      }
      if (expectedRevision !== undefined && draftContentRevision(version) !== expectedRevision)
        throw new PublicationConflict('STALE_VERSION');
      return version;
    },
    publishAtomically({ programId, versionId, actor, expectedRevision }) {
      return expectedRevision === undefined
        ? repository.publishVersion(programId, versionId, actor.id)
        : repository.publishVersion(programId, versionId, actor.id, expectedRevision);
    },
  };
  return new PublishProgramUseCase(port, assertPublishableVersion);
}
