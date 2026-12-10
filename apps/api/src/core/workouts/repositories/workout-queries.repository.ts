import { Injectable } from '@nestjs/common';

import { PrismaService } from '#infra/database/index';
import { Prisma } from '#prisma/client';
import { ownedWorkoutReadWhere } from '../policies/workout-access.policy.js';
import {
  workoutExportSelect,
  workoutIdempotencySelect,
  workoutSelect,
  workoutSummarySelect,
} from '../selects/workout.select.js';
import type { FindManyWorkoutsParams } from '../types/workout.types.js';

/** Read-only workout queries and pagination, shared by the command repository. */
@Injectable()
export class WorkoutQueriesRepository {
  constructor(protected readonly prisma: PrismaService) {}

  // FIND MANY
  async findMany({
    where = {},
    skip,
    take,
    orderBy = [{ createdAt: 'desc' }, { id: 'desc' }],
  }: FindManyWorkoutsParams) {
    const [data, total] = await this.prisma.$transaction([
      this.prisma.workout.findMany({
        where,
        skip,
        take,
        orderBy,
        select: workoutSelect,
      }),

      this.prisma.workout.count({ where }),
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

  /** Opt-in compact page for list screens, without nested exercise/sets. */
  async findManySummary({
    where = {},
    skip,
    take,
    orderBy = [{ createdAt: 'desc' }, { id: 'desc' }],
  }: FindManyWorkoutsParams) {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.workout.findMany({
        where,
        skip,
        take,
        orderBy,
        select: workoutSummarySelect,
      }),
      this.prisma.workout.count({ where }),
    ]);

    return {
      data: rows.map(({ _count, ...workout }) => ({
        ...workout,
        exerciseCount: _count.exercises,
      })),
      meta: {
        total,
        skip,
        take,
        totalPages: Math.ceil(total / take),
      },
    };
  }

  /**
   * Private aggregate for a caller-owned, authorized snapshot transaction.
   * No athlete IDs, titles, notes or set results leave persistence.
   */
  async readAdminWorkoutMetrics(tx: Prisma.TransactionClient, asOf: Date) {
    const end = new Date(asOf.getTime());
    const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
      throw new RangeError('Invalid workout metrics time');
    }
    const window = { gte: start, lt: end };
    const athlete = { deletedAt: null };
    const groups = await tx.workout.groupBy({
      by: ['status'],
      where: { athlete, createdAt: window },
      _count: { _all: true },
    });
    const count = (status: 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED') =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    const planned = count('PLANNED');
    const inProgress = count('IN_PROGRESS');
    const completed = count('COMPLETED');
    const cancelled = count('CANCELLED');
    const day = new Date(end.getTime() - 24 * 60 * 60 * 1000);
    const week = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
    // Aggregate in PostgreSQL; never materialize a list of athlete IDs.
    // The existing caller owns the repeatable-read snapshot and permission check.
    const [activity] = await tx.$queryRaw<
      Array<{ completed: bigint; last24Hours: bigint; last7Days: bigint; last30Days: bigint }>
    >`
      SELECT COUNT(*) AS "completed",
        COUNT(DISTINCT w."athlete_id") FILTER (WHERE w."completed_at" >= ${day}) AS "last24Hours",
        COUNT(DISTINCT w."athlete_id") FILTER (WHERE w."completed_at" >= ${week}) AS "last7Days",
        COUNT(DISTINCT w."athlete_id") AS "last30Days"
      FROM "workouts" w
      INNER JOIN "users" u ON u."id" = w."athlete_id"
      WHERE u."deleted_at" IS NULL
        AND w."status" = 'COMPLETED'
        AND w."completed_at" >= ${start}
        AND w."completed_at" < ${end}
    `;
    if (!activity) throw new Error('Missing workout activity aggregate');
    const toCount = (value: bigint) => {
      const count = Number(value);
      if (typeof value !== 'bigint' || !Number.isSafeInteger(count) || count < 0) {
        throw new RangeError('Invalid workout activity count');
      }
      return count;
    };
    const completedDuringWindow = toCount(activity.completed);
    return {
      window: { from: start.toISOString(), toExclusive: end.toISOString() },
      created: {
        total: planned + inProgress + completed + cancelled,
        planned,
        inProgress,
        completed,
        cancelled,
      },
      completedDuringWindow,
      workoutParticipants: {
        last24Hours: toCount(activity.last24Hours),
        last7Days: toCount(activity.last7Days),
        last30Days: toCount(activity.last30Days),
      },
    };
  }

  // FIND BY ID
  async findById(id: string, where: Prisma.WorkoutWhereInput = {}) {
    return this.prisma.workout.findFirst({
      where: {
        AND: [{ id }, where],
      },
      select: workoutSelect,
    });
  }

  async findCompletedExport(id: string, athleteId: string) {
    return this.prisma.workout.findFirst({
      where: { id, ...ownedWorkoutReadWhere(athleteId), status: 'COMPLETED' },
      select: workoutExportSelect,
    });
  }

  // Find only the stored fingerprint and id; never expose them in HTTP DTOs.
  async findByIdempotencyKey(athleteId: string, key: string) {
    return this.prisma.workout.findFirst({
      where: {
        ...ownedWorkoutReadWhere(athleteId),
        idempotencyKey: key,
      },
      select: workoutIdempotencySelect,
    });
  }
}
