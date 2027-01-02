import { randomUUID } from 'node:crypto';

import { ForbiddenException, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { ExercisesService } from '../../../src/core/exercises/services/exercises.service.js';
import { UsersRepository } from '../../../src/core/accounts/repositories/users.repository.js';
import { UsersService } from '../../../src/core/accounts/services/users.service.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Exercise management revocation races (PostgreSQL)', () => {
  // These legacy race fixtures isolate the pre-existing capability/membership
  // lock. Exact session races are exercised separately against real HTTP.
  const checkAdminSession = async () => undefined;
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let exercises: ExercisesService;
  let users: UsersService;
  let usersRepository: UsersRepository;
  const suffix = randomUUID();
  let adminId = '';
  const exerciseIds: string[] = [];

  beforeAll(async () => {
    useTestDatabase();
    const moduleRef = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    exercises = app.get(ExercisesService);
    users = app.get(UsersService);
    usersRepository = app.get(UsersRepository);

    const user = await prisma.user.create({
      data: {
        email: `exercise-management-lock-${suffix}@example.test`,
        passwordHash: 'fixture-hash',
        role: 'ADMIN',
      },
      select: { id: true },
    });
    adminId = user.id;
  }, 20_000);

  afterAll(async () => {
    try {
      if (!prisma) return;
      if (exerciseIds.length > 0) {
        await prisma.exercise.deleteMany({ where: { id: { in: exerciseIds } } });
      }
      if (adminId) {
        await prisma.user.deleteMany({ where: { id: adminId } });
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  it.each(['update', 'archive'] as const)(
    'blocks a stale Admin %s while concurrent moderation commits demotion',
    async (operation) => {
      await prisma.user.update({ where: { id: adminId }, data: { role: 'ADMIN' } });
      const initialName = `Global ${operation} ${suffix}`;
      const exercise = await prisma.exercise.create({
        data: { name: initialName, source: 'GLOBAL', exerciseType: 'STRENGTH' },
        select: { id: true },
      });
      exerciseIds.push(exercise.id);

      let markHeld!: () => void;
      const held = new Promise<void>((resolve) => {
        markHeld = resolve;
      });
      let releaseLock!: () => void;
      const release = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      let markWriteAttempt!: () => void;
      const attempted = new Promise<void>((resolve) => {
        markWriteAttempt = resolve;
      });

      const original = usersRepository.findCapabilitySnapshotForWrite.bind(usersRepository);
      const spy = vi.spyOn(usersRepository, 'findCapabilitySnapshotForWrite');
      spy.mockImplementation(async (tx, id) => {
        if (id === adminId) markWriteAttempt();
        return original(tx, id);
      });

      const moderation = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "users" WHERE "id" = ${adminId} FOR UPDATE
        `;
        await tx.user.update({ where: { id: adminId }, data: { role: 'ATHLETE' } });
        markHeld();
        await release;
      });

      let pending: Promise<unknown> | undefined;
      try {
        await held;
        // READ COMMITTED still exposes Admin status until moderation commits.
        expect((await users.getAccountCapabilities(adminId)).admin).toBe(true);

        const actor = { id: adminId, role: 'ADMIN' as const };
        pending = (
          operation === 'update'
            ? exercises.update(exercise.id, actor, { name: 'FORBIDDEN UPDATE' }, checkAdminSession)
            : exercises.archive(exercise.id, actor, checkAdminSession)
        ).then(
          () => 'UNEXPECTED_WRITE',
          (error: unknown) => error,
        );

        // The final account lock must wait behind the uncommitted demotion.
        await attempted;
        releaseLock();
        await moderation;

        await expect(pending).resolves.toBeInstanceOf(ForbiddenException);
        const actual = await prisma.exercise.findUniqueOrThrow({
          where: { id: exercise.id },
          select: { name: true, isArchived: true },
        });
        expect(actual).toEqual({ name: initialName, isArchived: false });
      } finally {
        releaseLock();
        spy.mockRestore();
        await moderation;
        if (pending) await pending;
      }
    },
    20_000,
  );
  it.each(['create', 'update', 'archive'] as const)(
    'fences GLOBAL %s after a concurrent membership role restriction commits',
    async (operation) => {
      // Earlier legacy demotion cases deliberately leave the shared account
      // non-Admin. This case must isolate membership restriction, not role loss.
      await prisma.user.update({ where: { id: adminId }, data: { role: 'ADMIN' } });
      expect((await users.getAccountCapabilities(adminId)).admin).toBe(true);
      const grantor = await prisma.user.create({
        data: {
          email: `br50-exercise-grantor-${randomUUID()}@example.test`,
          passwordHash: 'fixture-only',
        },
      });
      const actor = { id: adminId, role: 'ADMIN' as const };
      const exercise = await prisma.exercise.create({
        data: {
          name: `BR50 global ${operation} ${suffix}`,
          source: 'GLOBAL',
          exerciseType: 'STRENGTH',
        },
      });
      exerciseIds.push(exercise.id);
      await prisma.muscleGroup.upsert({
        where: { slug: 'chest' },
        update: {},
        create: { slug: 'chest', name: 'Chest' },
      });
      await prisma.adminMembership.create({
        data: {
          userId: adminId,
          status: 'ACTIVE',
          role: 'SUPER_ADMIN',
          origin: 'EXPLICIT_ASSIGNMENT',
          grantedAt: new Date(),
          grantedById: grantor.id,
        },
      });
      const before = await prisma.exercise.count({ where: { createdById: adminId } });
      let pending: Promise<unknown> | undefined;
      let blocked = false;
      try {
        await prisma.$transaction(
          async (tx) => {
            const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid FROM "users" WHERE "id" = ${adminId} FOR UPDATE
          `;
            await tx.adminMembership.update({
              where: { userId: adminId },
              data: { role: 'ADMIN' },
            });
            const action =
              operation === 'create'
                ? exercises.create(
                    actor,
                    {
                      name: 'BR50 denied create',
                      muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }],
                      equipment: [],
                    },
                    checkAdminSession,
                  )
                : operation === 'update'
                  ? exercises.update(
                      exercise.id,
                      actor,
                      { name: 'BR50 denied update' },
                      checkAdminSession,
                    )
                  : exercises.archive(exercise.id, actor, checkAdminSession);
            pending = action.then(
              (value) => value,
              (error) => error,
            );
            for (let i = 0; i < 100; i++) {
              const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
              SELECT EXISTS(SELECT 1 FROM pg_stat_activity a
                WHERE a.datname=current_database() AND ${holder!.pid}=ANY(pg_blocking_pids(a.pid))) AS blocked
            `;
              if (state?.blocked) {
                blocked = true;
                break;
              }
              await new Promise<void>((resolve) => setTimeout(resolve, 25));
            }
          },
          { timeout: 15_000 },
        );
        expect(blocked).toBe(true);
        expect(await pending).toBeInstanceOf(ForbiddenException);
        expect(await prisma.exercise.findUniqueOrThrow({ where: { id: exercise.id } })).toEqual(
          exercise,
        );
        expect(await prisma.exercise.count({ where: { createdById: adminId } })).toBe(before);
      } finally {
        await pending;
        // Preserve cleanup even if the regression discovers an unexpected create.
        const unexpected = await prisma.exercise.findMany({
          where: { createdById: adminId, name: 'BR50 denied create' },
          select: { id: true },
        });
        exerciseIds.push(...unexpected.map((row) => row.id));
        await prisma.adminMembership.deleteMany({ where: { userId: adminId } });
        await prisma.user.delete({ where: { id: grantor.id } });
      }
    },
    20_000,
  );
});
