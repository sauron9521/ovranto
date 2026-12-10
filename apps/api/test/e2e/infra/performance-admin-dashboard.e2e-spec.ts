import { randomUUID } from 'node:crypto';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '#prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { useTestDatabase } from '../../utility/test-db-helper.js';
import {
  sanitizeExplain,
  summarizeExplainDiagnostics,
  type ExplainRow,
} from '../../utility/safe-explain-plan.js';

const USERS = 1000;
const WORKOUTS_PER_USER = 20;
const DAY = 86_400_000;
const END = new Date('2040-04-01T12:00:00.000Z');
const START = new Date(END.getTime() - 30 * DAY);
const ROLLBACK = Symbol('rollback dashboard fixtures');

describe('Admin dashboard aggregate SQL plans (synthetic test database only)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    useTestDatabase();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL! }),
    });
    await prisma.$connect();
  }, 20_000);

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('profiles registration, workout cohort and participation aggregates and rolls back fixtures', async () => {
    const prefix = randomUUID();
    const ids = Array.from({ length: USERS }, () => randomUUID());
    const observations: Array<{
      metric: string;
      sample: number;
      plan: ReturnType<typeof sanitizeExplain>;
      diagnostics: ReturnType<typeof summarizeExplainDiagnostics>;
    }> = [];
    const analyzed = process.env.API_PERF_ADMIN_DASHBOARD_ANALYZE === '1';
    try {
      await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL statement_timeout = '10s'`;
          await tx.user.createMany({
            data: ids.map((id, i) => ({
              id,
              email: `dashboard-profile-${prefix}-${i}@example.test`,
              passwordHash: 'synthetic-fixture-not-for-login',
              createdAt: new Date(END.getTime() - ((i % 90) + 1) * DAY),
              status: i % 5 === 0 ? ('SUSPENDED' as const) : ('ACTIVE' as const),
              deletedAt: i % 10 === 0 ? END : null,
            })),
          });
          const statuses = ['COMPLETED', 'PLANNED', 'IN_PROGRESS', 'CANCELLED'] as const;
          // Bounded inserts avoid PostgreSQL parameter limits.
          for (let offset = 0; offset < USERS; offset += 50) {
            await tx.workout.createMany({
              data: ids.slice(offset, offset + 50).flatMap((id, i) =>
                Array.from({ length: WORKOUTS_PER_USER }, (_, j) => {
                  const status = statuses[(offset + i + j) % statuses.length]!;
                  const createdAt = new Date(
                    END.getTime() - ((((offset + i) * 7 + j * 3) % 90) + 1) * DAY,
                  );
                  return {
                    athleteId: id,
                    createdById: id,
                    title: 'Synthetic dashboard workout',
                    status,
                    createdAt,
                    completedAt: status === 'COMPLETED' ? createdAt : null,
                  };
                }),
              ),
            });
          }
          expect(await tx.user.count({ where: { id: { in: ids } } })).toBe(USERS);
          expect(await tx.workout.count({ where: { athleteId: { in: ids } } })).toBe(
            USERS * WORKOUTS_PER_USER,
          );
          // ANALYZE modifies planner statistics; opt in only on a dedicated
          // disposable database, never on a shared worker or service database.
          if (analyzed) await tx.$executeRaw`ANALYZE users, workouts`;
          const day = new Date(END.getTime() - DAY);
          const week = new Date(END.getTime() - 7 * DAY);
          for (let sample = 1; sample <= 3; sample++) {
            const capture = (metric: string, rows: ExplainRow[]) => {
              const plan = sanitizeExplain(rows);
              expect(plan.root.nodeType).not.toBe('Unknown');
              expect(plan.executionMs).toBeGreaterThanOrEqual(0);
              expect(plan.root.actualRows).toBeGreaterThan(0);
              observations.push({
                metric,
                sample,
                plan,
                diagnostics: summarizeExplainDiagnostics(plan),
              });
            };
            // Fixed SQL equivalents for the two Prisma groupBy calls. They
            // model predicates/aggregation, not the exact generated SQL text.
            capture(
              'registration-cohort',
              await tx.$queryRaw<ExplainRow[]>`
            EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
            SELECT status, COUNT(*) FROM users
            WHERE deleted_at IS NULL AND created_at >= ${START} AND created_at < ${END}
            GROUP BY status
          `,
            );
            capture(
              'workout-cohort',
              await tx.$queryRaw<ExplainRow[]>`
            EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
            SELECT w.status, COUNT(*) FROM workouts w
            INNER JOIN users u ON u.id = w.athlete_id
            WHERE u.deleted_at IS NULL AND w.created_at >= ${START} AND w.created_at < ${END}
            GROUP BY w.status
          `,
            );
            // Same predicates and aggregate expressions as the private
            // readAdminWorkoutMetrics completion/participation SQL.
            capture(
              'workout-participation',
              await tx.$queryRaw<ExplainRow[]>`
            EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
            SELECT COUNT(*) AS "completed",
              COUNT(DISTINCT w.athlete_id) FILTER (WHERE w.completed_at >= ${day}) AS "last24Hours",
              COUNT(DISTINCT w.athlete_id) FILTER (WHERE w.completed_at >= ${week}) AS "last7Days",
              COUNT(DISTINCT w.athlete_id) AS "last30Days"
            FROM workouts w INNER JOIN users u ON u.id = w.athlete_id
            WHERE u.deleted_at IS NULL AND w.status = 'COMPLETED'
              AND w.completed_at >= ${START} AND w.completed_at < ${END}
          `,
            );
          }
          throw ROLLBACK;
        },
        { maxWait: 10_000, timeout: 45_000 },
      );
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    }
    expect(observations).toHaveLength(9);
    expect(await prisma.user.count({ where: { id: { in: ids } } })).toBe(0);
    expect(await prisma.workout.count({ where: { athleteId: { in: ids } } })).toBe(0);
    if (process.env.API_PERF_EXPLAIN_REPORT === '1') {
      console.info(
        'ADMIN_DASHBOARD_EXPLAIN ' +
          JSON.stringify({
            schemaVersion: 1,
            users: USERS,
            workouts: USERS * WORKOUTS_PER_USER,
            analyzed,
            observations,
          }),
      );
    }
  }, 65_000);
});
