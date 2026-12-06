import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaModule, PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Workout template schema (PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ownerId: string, otherId: string, exerciseId: string;
  beforeAll(async () => {
    useTestDatabase();
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    ownerId = (
      await prisma.user.create({
        data: { email: randomUUID() + '@example.com', passwordHash: 'test-hash' },
      })
    ).id;
    otherId = (
      await prisma.user.create({
        data: { email: randomUUID() + '@example.com', passwordHash: 'test-hash', role: 'TRAINER' },
      })
    ).id;
    exerciseId = (
      await prisma.exercise.create({
        data: {
          name: 'Template fixture ' + randomUUID(),
          source: 'GLOBAL',
          exerciseType: 'STRENGTH',
        },
      })
    ).id;
  }, 20000);
  afterAll(async () => {
    try {
      if (prisma) {
        const owners = [ownerId, otherId].filter(Boolean);
        await prisma.workoutTemplate.deleteMany({ where: { ownerId: { in: owners } } });
        await prisma.templateFolder.deleteMany({ where: { ownerId: { in: owners } } });
        if (exerciseId) await prisma.exercise.delete({ where: { id: exerciseId } });
        await prisma.user.deleteMany({ where: { id: { in: owners } } });
      }
    } finally {
      await app?.close();
    }
  }, 20000);
  it('enforces folder owner, active positions and archive slot reuse', async () => {
    const folder = await prisma.templateFolder.create({
      data: { ownerId, name: 'Strength', sortOrder: 0 },
    });
    await expect(
      prisma.templateFolder.create({ data: { ownerId, name: 'Duplicate position', sortOrder: 0 } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    const other = await prisma.templateFolder.create({
      data: { ownerId: otherId, name: 'Other', sortOrder: 0 },
    });
    await expect(
      prisma.workoutTemplate.create({
        data: { ownerId, folderId: other.id, title: 'Foreign folder', sortOrder: 0 },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    const root = await prisma.workoutTemplate.create({
      data: { ownerId, title: 'Root', sortOrder: 0 },
    });
    await expect(
      prisma.workoutTemplate.create({ data: { ownerId, title: 'Duplicate root', sortOrder: 0 } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    const nested = await prisma.workoutTemplate.create({
      data: { ownerId, folderId: folder.id, title: 'Nested', sortOrder: 0 },
    });
    await expect(
      prisma.workoutTemplate.create({
        data: { ownerId, folderId: folder.id, title: 'Duplicate nested', sortOrder: 0 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(prisma.templateFolder.delete({ where: { id: folder.id } })).rejects.toMatchObject({
      code: 'P2003',
    });
    await prisma.workoutTemplate.update({
      where: { id: root.id },
      data: { archivedAt: new Date() },
    });
    expect(
      (await prisma.workoutTemplate.create({ data: { ownerId, title: 'New root', sortOrder: 0 } }))
        .id,
    ).not.toBe(root.id);
    await prisma.workoutTemplate.update({
      where: { id: nested.id },
      data: { archivedAt: new Date() },
    });
    await prisma.templateFolder.update({
      where: { id: folder.id },
      data: { archivedAt: new Date() },
    });
    expect(
      (await prisma.templateFolder.create({ data: { ownerId, name: 'New folder', sortOrder: 0 } }))
        .id,
    ).not.toBe(folder.id);
  });
  it('persists typed prescriptions and rejects invalid order, references and target values', async () => {
    await expect(
      prisma.templateFolder.create({ data: { ownerId, name: 'Invalid order', sortOrder: -1 } }),
    ).rejects.toThrow();
    const template = await prisma.workoutTemplate.create({
      data: {
        ownerId,
        title: 'Independent session',
        sortOrder: 2,
        exercises: {
          create: {
            exerciseId,
            exerciseNameSnapshot: 'Bench press',
            exerciseTypeSnapshot: 'STRENGTH',
            sortOrder: 0,
            sets: {
              create: {
                setNumber: 1,
                plannedReps: 8,
                plannedWeightKg: 62.5,
                restSeconds: 0,
                targetRpe: 8.5,
                targetRir: 0,
              },
            },
          },
        },
      },
      include: { exercises: { include: { sets: true } } },
    });
    const ex = template.exercises[0]!,
      set = ex.sets[0]!;
    expect(set.plannedWeightKg?.toString()).toBe('62.5');
    expect(set.targetRpe?.toString()).toBe('8.5');
    expect(set.targetRir).toBe(0);
    expect(set.restSeconds).toBe(0);
    await expect(
      prisma.workoutTemplateExercise.create({
        data: {
          templateId: template.id,
          exerciseId,
          exerciseNameSnapshot: 'Bench press',
          exerciseTypeSnapshot: 'STRENGTH',
          sortOrder: 0,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.workoutTemplateSet.create({ data: { templateExerciseId: ex.id, setNumber: 1 } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    for (const invalid of [
      { setNumber: 0 },
      { setNumber: 2, plannedReps: 0 },
      { setNumber: 2, plannedWeightKg: -1 },
      { setNumber: 2, targetRpe: 0 },
      { setNumber: 2, targetRir: 11 },
    ])
      await expect(
        prisma.workoutTemplateSet.create({ data: { templateExerciseId: ex.id, ...invalid } }),
      ).rejects.toThrow();
    await expect(prisma.exercise.delete({ where: { id: exerciseId } })).rejects.toMatchObject({
      code: 'P2003',
    });
    await prisma.workoutTemplate.delete({ where: { id: template.id } });
    expect(await prisma.workoutTemplateExercise.count({ where: { id: ex.id } })).toBe(0);
    expect(await prisma.workoutTemplateSet.count({ where: { id: set.id } })).toBe(0);
  });
});
