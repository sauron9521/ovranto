import { ConflictException, Injectable } from '@nestjs/common';

import { PrismaService } from '#infra/database/index';
import { deriveAccountCapabilities } from '#core/accounts/public-api';
import {
  InvitationAlreadyExists,
  type CreateInvitationCommand,
} from '../application/create-invitation.js';
import {
  PendingInvitationConflict,
  type AcceptInvitationCommand,
  type ClosePendingInvitationCommand,
} from '../application/pending-invitation-transition.js';
import { lockActiveRelationshipActor } from './lock-active-relationship-actor.js';
import { publishRelationshipTransition } from './publish-relationship-transition.js';
import {
  athleteExerciseRelationshipWhere,
  fullRelationshipReadWhere,
  trainerRelationshipReadWhere,
} from '../policies/trainer-athlete-read.policy.js';
import { Prisma } from '#prisma/client';
import { hasPrismaErrorCode } from '#infra/database/prisma-errors';
import {
  trainerAthleteHistoricalSelect,
  trainerAthleteSelect,
} from '../selects/trainer-athlete.select.js';
import type { FindManyTrainerAthletesParams } from '../types/trainer-athlete.types.js';

@Injectable()
export class TrainerAthletesRepository {
  constructor(private readonly prisma: PrismaService) {}

  // FIND MANY
  async findMany({
    where,
    skip,
    take,
    orderBy = [{ createdAt: 'desc' }, { id: 'desc' }],
  }: FindManyTrainerAthletesParams) {
    const [data, total] = await this.prisma.$transaction([
      this.prisma.trainerAthleteRelationship.findMany({
        where,
        skip,
        take,
        orderBy,
        select: trainerAthleteSelect,
      }),

      this.prisma.trainerAthleteRelationship.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        skip,
        take,
        totalPages: Math.ceil(total / take),
      },
    };
  }

  // FIND BY ID
  async findById(id: string, where: Prisma.TrainerAthleteRelationshipWhereInput = {}) {
    return this.prisma.trainerAthleteRelationship.findFirst({
      where: {
        AND: [{ id }, where],
      },
      select: trainerAthleteSelect,
    });
  }

  // FIND OPEN RELATIONSHIP
  async findOpenByPair(trainerId: string, athleteId: string) {
    return this.prisma.trainerAthleteRelationship.findFirst({
      where: {
        trainerId,
        athleteId,
        status: {
          in: ['PENDING', 'ACTIVE'],
        },
      },
      select: {
        id: true,
        status: true,
      },
    });
  }

  // CREATE
  async createWithCurrentCapabilities(input: CreateInvitationCommand) {
    try {
      return await this.createInvitationAtomically(input);
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2002')) {
        throw new InvitationAlreadyExists();
      }
      throw error;
    }
  }

  private async createInvitationAtomically({
    trainerId,
    athleteId,
    initiatedById,
  }: CreateInvitationCommand) {
    // All validation below takes place while the same PostgreSQL transaction
    // holds locks protecting changes to the relevant account/profile rows.
    // This serializes profile revocation with invitation creation.
    if (trainerId === athleteId || (initiatedById !== trainerId && initiatedById !== athleteId)) {
      throw new ConflictException('Invalid relationship participants');
    }

    return this.prisma.$transaction(async (tx) => {
      if (!(await this.lockEligibleParticipants(tx, trainerId, athleteId))) {
        throw new ConflictException('Relationship participants are no longer eligible');
      }

      const relationship = await tx.trainerAthleteRelationship.create({
        data: {
          trainer: { connect: { id: trainerId } },
          athlete: { connect: { id: athleteId } },
          initiatedBy: { connect: { id: initiatedById } },
        },
        select: trainerAthleteSelect,
      });
      await publishRelationshipTransition(tx, relationship);
      return relationship;
    });
  }

  /** Account and profile locks must be held until the invitation write commits. */
  private async lockEligibleParticipants(
    tx: Prisma.TransactionClient,
    trainerId: string,
    athleteId: string,
  ): Promise<boolean> {
    if (trainerId === athleteId) return false;
    const ids = [trainerId, athleteId].sort();
    const lockedUsers = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "users"
      WHERE "id" IN (${Prisma.join(ids)})
      ORDER BY "id"
      FOR UPDATE
    `;
    if (lockedUsers.length !== 2) return false;

    // The user lock prevents a new profile; the existing profile needs its own lock.
    await tx.$queryRaw`
      SELECT "id"
      FROM "trainer_profiles"
      WHERE "user_id" = ${trainerId}
      FOR UPDATE
    `;

    const participants = await tx.user.findMany({
      where: { id: { in: ids }, deletedAt: null, status: 'ACTIVE' },
      select: {
        id: true,
        role: true,
        trainerProfile: { select: { isActive: true } },
      },
    });
    const trainer = participants.find((person) => person.id === trainerId);
    const athlete = participants.find((person) => person.id === athleteId);
    return Boolean(
      trainer &&
      athlete &&
      deriveAccountCapabilities(trainer).trainer &&
      deriveAccountCapabilities(athlete).athlete,
    );
  }

  async acceptPendingInvitation({ relationshipId, actorId, respondedAt }: AcceptInvitationCommand) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialize pending transitions on the relationship, then lock users
        // in stable order and the trainer profile, as for assignment writes.
        const [pending] = await tx.$queryRaw<
          Array<{ trainerId: string; athleteId: string; initiatedById: string }>
        >`
          SELECT "trainer_id" AS "trainerId", "athlete_id" AS "athleteId", "initiated_by_id" AS "initiatedById"
          FROM "trainer_athletes"
          WHERE "id" = ${relationshipId} AND "status" = 'PENDING'
          FOR UPDATE
        `;
        if (
          !pending ||
          ![pending.trainerId, pending.athleteId].includes(pending.initiatedById) ||
          ![pending.trainerId, pending.athleteId].includes(actorId) ||
          pending.initiatedById === actorId ||
          !(await this.lockEligibleParticipants(tx, pending.trainerId, pending.athleteId))
        ) {
          throw new PendingInvitationConflict();
        }

        const relationship = await tx.trainerAthleteRelationship.update({
          where: {
            id: relationshipId,
            status: 'PENDING',
            trainerId: pending.trainerId,
            athleteId: pending.athleteId,
            initiatedById: pending.initiatedById,
          },
          data: { status: 'ACTIVE', respondedAt },
          select: trainerAthleteSelect,
        });
        await publishRelationshipTransition(tx, relationship);
        return relationship;
      });
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2025')) {
        throw new PendingInvitationConflict();
      }
      throw error;
    }
  }

  async closePendingInvitation(command: ClosePendingInvitationCommand) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [pending] = await tx.$queryRaw<
          Array<{ trainerId: string; athleteId: string; initiatedById: string }>
        >`
          SELECT "trainer_id" AS "trainerId", "athlete_id" AS "athleteId", "initiated_by_id" AS "initiatedById"
          FROM "trainer_athletes"
          WHERE "id" = ${command.relationshipId} AND "status" = 'PENDING'
          FOR UPDATE
        `;
        if (
          !pending ||
          ![pending.trainerId, pending.athleteId].includes(command.actorId) ||
          (command.status === 'DECLINED'
            ? pending.initiatedById === command.actorId
            : pending.initiatedById !== command.actorId) ||
          !(await lockActiveRelationshipActor(tx, command.actorId))
        ) {
          throw new PendingInvitationConflict();
        }
        const data =
          command.status === 'DECLINED'
            ? { status: command.status, respondedAt: command.respondedAt }
            : {
                status: command.status,
                endedAt: command.endedAt,
                endedBy: { connect: { id: command.actorId } },
                endReason: command.endReason,
              };
        const relationship = await tx.trainerAthleteRelationship.update({
          where: { id: command.relationshipId, status: 'PENDING' },
          data,
          select:
            pending.trainerId === command.actorId
              ? trainerAthleteHistoricalSelect
              : trainerAthleteSelect,
        });
        await publishRelationshipTransition(tx, relationship);
        return relationship;
      });
    } catch (error) {
      if (hasPrismaErrorCode(error, 'P2025')) {
        throw new PendingInvitationConflict();
      }
      throw error;
    }
  }

  // ACTIVE TRAINERS FOR ATHLETE
  async findActiveTrainerIdsForAthlete(athleteId: string): Promise<string[]> {
    const relationships = await this.prisma.trainerAthleteRelationship.findMany({
      where: athleteExerciseRelationshipWhere(athleteId),
      select: {
        trainerId: true,
      },
    });

    return relationships.map((item) => item.trainerId);
  }

  // ACTIVE ATHLETES FOR TRAINER
  async findActiveAthleteIdsForTrainer(trainerId: string): Promise<string[]> {
    const relationships = await this.prisma.trainerAthleteRelationship.findMany({
      where: {
        ...trainerRelationshipReadWhere(trainerId, true),
        status: 'ACTIVE',
      },
      select: {
        athleteId: true,
      },
    });

    return relationships.map((item) => item.athleteId);
  }

  /**
   * Safe mixed-role history: every page is loaded with the restricted
   * projection first, then full details are fetched only while the
   * relationship is open or the current user is its athlete.
   */
  async findManyForParticipant(
    {
      where,
      skip,
      take,
      orderBy = [{ createdAt: 'desc' }, { id: 'desc' }],
    }: FindManyTrainerAthletesParams,
    actorId: string,
    hasTrainerCapability: boolean,
  ) {
    const [historical, total] = await this.prisma.$transaction([
      this.prisma.trainerAthleteRelationship.findMany({
        where,
        skip,
        take,
        orderBy,
        select: trainerAthleteHistoricalSelect,
      }),
      this.prisma.trainerAthleteRelationship.count({ where }),
    ]);

    const fullIds = historical
      .filter(
        (item) =>
          item.athleteId === actorId ||
          (hasTrainerCapability && (item.status === 'ACTIVE' || item.status === 'PENDING')),
      )
      .map((item) => item.id);

    const fullRelationships = fullIds.length
      ? await this.prisma.trainerAthleteRelationship.findMany({
          where: {
            AND: [
              where,
              {
                id: { in: fullIds },
                ...fullRelationshipReadWhere(actorId, hasTrainerCapability),
              },
            ],
          },
          select: trainerAthleteSelect,
        })
      : [];

    const fullById = new Map(fullRelationships.map((item) => [item.id, item]));

    return {
      data: historical.map((item) => fullById.get(item.id) ?? item),
      meta: {
        total,
        skip,
        take,
        totalPages: Math.ceil(total / take),
      },
    };
  }

  async findRestrictedById(id: string, where: Prisma.TrainerAthleteRelationshipWhereInput) {
    return this.prisma.trainerAthleteRelationship.findFirst({
      where: { AND: [{ id }, where] },
      select: trainerAthleteHistoricalSelect,
    });
  }
}
