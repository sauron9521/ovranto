import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';

import type { ExerciseSource, ExerciseVisibility, Prisma } from '#prisma/client';
import type {
  ExerciseAccessContext,
  ExerciseActor,
  ExerciseCreationScope,
} from '../types/exercise.types.js';

import {
  ordinaryExerciseOwnerWhere,
  ordinaryExerciseTrainerWhere,
} from './ordinary-exercise-eligibility.policy.js';

/** Ownership survives Trainer approval revocation, not account suspension or Admin promotion. */
function ownCustomExerciseWhere(
  actor: ExerciseActor,
  source: 'ATHLETE_CUSTOM' | 'TRAINER_CUSTOM',
): Prisma.ExerciseWhereInput {
  return { source, createdById: actor.id, createdBy: { is: ordinaryExerciseOwnerWhere() } };
}

/** Centralizes all exercise read and write visibility rules. */
export function buildExerciseVisibilityWhere(
  actor: ExerciseActor | null,
  access: ExerciseAccessContext,
): Prisma.ExerciseWhereInput {
  if (!actor) {
    return { source: 'GLOBAL' };
  }

  if (actor.role === 'ADMIN') {
    // Admin capability does not authorize reading private Athlete/Trainer exercises.
    // Catalog moderation of personal content requires a separate, audited permission.
    return { source: 'GLOBAL' };
  }

  // Both non-Admin roles have Athlete capability while the account is active.
  // The live relationship/grant predicates, not the legacy role, determine collaboration access.
  if (actor.role === 'ATHLETE' || actor.role === 'TRAINER') {
    return {
      OR: [
        { source: 'GLOBAL' },

        ownCustomExerciseWhere(actor, 'ATHLETE_CUSTOM'),

        // An approved ATHLETE-role trainer can create Trainer-scoped exercises.
        // Ownership grants access to their own creations even if approval ends.
        ownCustomExerciseWhere(actor, 'TRAINER_CUSTOM'),

        // Current trainers may also read explicitly shared Athlete exercises.
        ...(access.activeAthleteIds.length > 0 ? [sharedAthleteExerciseWhere(actor, access)] : []),
        {
          source: 'TRAINER_CUSTOM',
          createdById: {
            in: access.activeTrainerIds,
          },
          // Re-check the relationship in the same SQL query. The context
          // above can be stale if collaboration ended after its lookup.
          createdBy: {
            is: {
              trainerRelationships: {
                some: {
                  athleteId: actor.id,
                  status: 'ACTIVE',
                  athlete: { is: ordinaryExerciseOwnerWhere() },
                },
              },
            },
          },
        },
      ],
    };
  }

  throw new ForbiddenException();
}

/**
 * Source selection is backward-compatible for clients without a creation scope:
 * legacy TRAINER defaults to trainer exercises, ATHLETE to personal exercises.
 * The session role is only a default preference; CURRENT persisted capabilities
 * are authoritative for authorization. A revoked Trainer retains Athlete use.
 */
type ExerciseCreationCapabilities = {
  athlete: boolean;
  trainer: boolean;
  admin: boolean;
};

export function resolveExerciseSource(
  actor: ExerciseActor,
  capabilities: ExerciseCreationCapabilities,
  creationScope?: ExerciseCreationScope,
): ExerciseSource {
  if (actor.role === 'ADMIN') {
    // The public creation-scope selector cannot elevate an Admin into an
    // Athlete or Trainer operation (or silently ignore an invalid intent).
    if (!capabilities.admin || creationScope !== undefined) {
      throw new ForbiddenException('You cannot create this exercise');
    }
    return 'GLOBAL';
  }

  // Neither a stale Athlete/Trainer session nor an Admin account can claim
  // personal data privileges that the persisted account does not grant.
  if (!capabilities.athlete || capabilities.admin) {
    throw new ForbiddenException('Only athletes can create personal exercises');
  }

  // Explicit intent never falls back to a different source after revocation.
  if (creationScope === 'TRAINER') {
    if (!capabilities.trainer) {
      throw new ForbiddenException('An active Trainer capability is required');
    }
    return 'TRAINER_CUSTOM';
  }

  if (creationScope === 'ATHLETE') {
    return 'ATHLETE_CUSTOM';
  }

  // Clients without creationScope preserve the old role-selected default.
  return actor.role === 'TRAINER' && capabilities.trainer ? 'TRAINER_CUSTOM' : 'ATHLETE_CUSTOM';
}

export function resolveExerciseVisibility(
  source: ExerciseSource,
  requested?: ExerciseVisibility,
): ExerciseVisibility | null {
  if (source !== 'ATHLETE_CUSTOM') {
    if (requested !== undefined) {
      throw new BadRequestException('Visibility is only available for athlete custom exercises');
    }

    return null;
  }

  return requested ?? 'PRIVATE';
}

/**
 * Narrow management lookups to an exercise the actor owns or a global exercise.
 * Foreign custom IDs never reach the service, so PATCH and DELETE cannot reveal
 * their existence via a different status from an unknown ID.
 * Global exercises are included to preserve 403 for non-admin writers.
 * Admin has only the global catalog, even for former previously owned custom data.
 */
export function buildExerciseManagementLookupWhere(
  actor: ExerciseActor,
): Prisma.ExerciseWhereInput {
  if (actor.role === 'ADMIN') return { isArchived: false, source: 'GLOBAL' };
  return {
    isArchived: false,
    OR: [{ source: 'GLOBAL' }, { source: { not: 'GLOBAL' }, createdById: actor.id }],
  };
}

export function assertCanManageExercise(
  actor: ExerciseActor,
  exercise: {
    source: ExerciseSource;
    createdById: string | null;
  },
): void {
  if (actor.role === 'ADMIN') {
    if (exercise.source === 'GLOBAL') return;
    throw new NotFoundException('Exercise not found');
  }

  if (exercise.source !== 'GLOBAL' && exercise.createdById === actor.id) {
    return;
  }

  if (exercise.source !== 'GLOBAL') {
    throw new NotFoundException('Exercise not found');
  }

  throw new ForbiddenException('You cannot modify this exercise');
}

export function getExerciseManagementWhere(
  actor: ExerciseActor,
  exercise: {
    id: string;
    source: ExerciseSource;
    createdById: string | null;
  },
): Prisma.ExerciseWhereUniqueInput {
  if (actor.role === 'ADMIN') {
    return {
      id: exercise.id,
      source: 'GLOBAL',
      isArchived: false,
    };
  }

  return {
    id: exercise.id,
    createdById: actor.id,
    source: exercise.source,
    isArchived: false,
  };
}

/** The global catalog is public; private library selections require current Trainer ownership. */
export function buildProgramExerciseLibraryWhere(trainerId: string): Prisma.ExerciseWhereInput {
  return {
    isArchived: false,
    OR: [
      { source: 'GLOBAL' },
      {
        source: 'TRAINER_CUSTOM',
        createdById: trainerId,
        createdBy: { is: ordinaryExerciseTrainerWhere() },
      },
    ],
  };
}

/** Same unrevoked grant + active relationship predicate for legacy and newly approved trainers. */
function sharedAthleteExerciseWhere(
  actor: ExerciseActor,
  access: ExerciseAccessContext,
): Prisma.ExerciseWhereInput {
  return {
    source: 'ATHLETE_CUSTOM',
    visibility: 'SELECTED_TRAINERS',
    createdById: { in: access.activeAthleteIds },
    trainerAccesses: {
      some: {
        trainerId: actor.id,
        revokedAt: null,
        // Re-check current TrainerProfile approval in this SAME SQL query.
        // A cached activeAthleteIds list must never outlive moderation.
        trainer: {
          is: ordinaryExerciseTrainerWhere(),
        },
      },
    },
    createdBy: {
      is: {
        athleteRelationships: {
          some: { trainerId: actor.id, status: 'ACTIVE' },
        },
      },
    },
  };
}
