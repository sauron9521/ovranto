import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  TRAINING_PROGRAM_EXERCISE_READER,
  type TrainingProgramExerciseReader,
} from '#core/exercises/public-api';
import { Prisma } from '#prisma/client';
import type { SaveTrainingProgramDraftDto } from '../dto/save-training-program-draft.dto.js';
import { draftContentSnapshot } from '../policies/draft-content-revision.js';
import { TrainingProgramVersionRepository } from '../repositories/training-program-version.repository.js';
import type { PublishProgramUseCase } from '../application/publish-program.use-case.js';
import { isWorkoutOutsideDuration } from '../domain/duration.policy.js';
import { DraftVersionCreationConflict } from '../application/draft-version-creation.js';
import {
  DraftVersionStateChanged,
  normalizeDraftVersionChanges,
} from '../application/draft-version-update.js';
import { trainerOwnedProgramWhere } from '../policies/training-program-owner-read.policy.js';
import { rethrowPublicationHttpError } from '../policies/training-program-publication.policy.js';
import { PUBLISH_PROGRAM_USE_CASE } from '../publication.provider.js';
import type { TrainingProgramVersionPayload } from '../types/training-program-payload.types.js';
import { TrainingProgramCrudService } from './training-program-crud.service.js';

import type {
  PublishedTrainingProgramVersionsQuery,
  TrainingProgramActor,
  UpdateTrainingProgramDraftInput,
} from '../types/training-program.types.js';

@Injectable()
export class TrainingProgramVersionService {
  constructor(
    private readonly repository: TrainingProgramVersionRepository,
    private readonly crudService: TrainingProgramCrudService,
    @Inject(PUBLISH_PROGRAM_USE_CASE)
    private readonly publication: PublishProgramUseCase<TrainingProgramVersionPayload>,
    @Inject(TRAINING_PROGRAM_EXERCISE_READER)
    private readonly exerciseReader: TrainingProgramExerciseReader,
  ) {}

  // ===========================================================================
  // FIND VERSIONS
  // ===========================================================================
  async findVersions(programId: string, actor: TrainingProgramActor) {
    await this.crudService.findOne(programId, actor);

    return this.repository.findVersions(programId, actor.id);
  }

  async findPublishedVersions(
    programId: string,
    actor: TrainingProgramActor,
    query: PublishedTrainingProgramVersionsQuery,
  ) {
    await this.crudService.findOne(programId, actor);

    const versions = await this.repository.findPublishedVersions(programId, actor.id, query);
    const data = versions.slice(0, query.limit);
    return {
      data,
      nextBeforeVersion: versions.length > query.limit ? data.at(-1)!.version : null,
    };
  }

  // ===========================================================================
  // FIND VERSION DETAILS
  // ===========================================================================
  async findVersion(programId: string, versionId: string, actor: TrainingProgramActor) {
    await this.crudService.findOne(programId, actor);

    const version = await this.repository.findVersionById(versionId, {
      programId,
      program: trainerOwnedProgramWhere(actor.id),
    });

    if (!version) {
      throw new NotFoundException('Training program version not found');
    }

    return version;
  }

  async findDraftContent(programId: string, versionId: string, actor: TrainingProgramActor) {
    const program = await this.crudService.findOne(programId, actor);
    if (program.status === 'ARCHIVED')
      throw new ConflictException('An archived program cannot be edited');
    const version = await this.repository.findVersionById(versionId, {
      programId,
      program: { ...trainerOwnedProgramWhere(actor.id), status: { not: 'ARCHIVED' } },
    });
    if (!version) throw new NotFoundException('Training program version not found');
    if (version.status !== 'DRAFT') throw new ConflictException('Published versions are immutable');
    return draftContentSnapshot(version);
  }

  async saveDraftContent(
    programId: string,
    versionId: string,
    actor: TrainingProgramActor,
    input: SaveTrainingProgramDraftDto,
  ) {
    const program = await this.crudService.findOne(programId, actor);
    if (program.status === 'ARCHIVED')
      throw new ConflictException('An archived program cannot be edited');
    const snapshots = new Map<
      string,
      Awaited<ReturnType<TrainingProgramExerciseReader['findAvailableForTrainingProgram']>>
    >();
    for (const change of input.changes) {
      if (change.kind === 'create-exercise' && !snapshots.has(change.values.exerciseId)) {
        snapshots.set(
          change.values.exerciseId,
          await this.exerciseReader.findAvailableForTrainingProgram(
            change.values.exerciseId,
            actor,
          ),
        );
      }
    }
    try {
      return draftContentSnapshot(
        await this.repository.saveDraftContent(programId, versionId, actor.id, input, snapshots),
      );
    } catch (error) {
      if (error instanceof DraftVersionStateChanged) throw new ConflictException(error.message);
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2025', 'P2003'].includes(error.code)
      )
        throw new ConflictException('Draft structure has changed. Reload and try again.');
      throw error;
    }
  }

  // ===========================================================================
  // CREATE NEXT DRAFT
  // ===========================================================================
  async createNextDraft(programId: string, actor: TrainingProgramActor) {
    const program = await this.crudService.findOne(programId, actor);

    if (program.status === 'ARCHIVED') {
      throw new ConflictException('An archived program cannot be edited');
    }

    const existingDraft = await this.repository.findDraftVersion(programId, actor.id);

    if (existingDraft) {
      throw new ConflictException('This program already has a draft version');
    }

    let draft: TrainingProgramVersionPayload | null;

    try {
      draft = await this.repository.createDraftFromLatestPublished(programId, actor.id);
    } catch (error) {
      if (error instanceof DraftVersionCreationConflict) {
        throw new ConflictException(error.message);
      }

      throw error;
    }

    if (!draft) {
      throw new ConflictException('No published version is available to create a new draft');
    }

    return draft;
  }

  // ===========================================================================
  // UPDATE DRAFT VERSION
  // ===========================================================================
  async updateDraftVersion(
    programId: string,
    versionId: string,
    actor: TrainingProgramActor,
    input: UpdateTrainingProgramDraftInput,
  ) {
    const program = await this.crudService.findOne(programId, actor);

    if (program.status === 'ARCHIVED') {
      throw new ConflictException('An archived program cannot be edited');
    }

    const version = await this.findVersion(programId, versionId, actor);

    if (version.status !== 'DRAFT') {
      throw new ConflictException('Published versions are immutable');
    }

    if (Object.keys(input).length === 0) {
      throw new BadRequestException('At least one field must be provided');
    }

    // Fast feedback for the client; the repository repeats this under a row
    // lock to protect against concurrent workout edits.
    const requestedWeeks = input.durationWeeks;
    if (
      typeof requestedWeeks === 'number' &&
      version.workouts.some((workout) =>
        isWorkoutOutsideDuration(workout.weekNumber, requestedWeeks),
      )
    ) {
      throw new BadRequestException('A workout week cannot exceed the program duration');
    }

    const changes = normalizeDraftVersionChanges(input);

    try {
      return await this.repository.updateDraftVersion(programId, versionId, actor.id, changes);
    } catch (error) {
      if (error instanceof DraftVersionStateChanged) {
        throw new ConflictException(error.message);
      }

      throw error;
    }
  }

  // ===========================================================================
  // PUBLISH VERSION
  // ===========================================================================
  async publishVersion(
    programId: string,
    versionId: string,
    actor: TrainingProgramActor,
    expectedRevision?: string,
  ) {
    try {
      return await this.publication.execute({
        programId,
        versionId,
        actor,
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
      });
    } catch (error) {
      return rethrowPublicationHttpError(error);
    }
  }
}
