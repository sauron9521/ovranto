import { randomUUID } from 'node:crypto';

import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { seedCatalog } from '../../../prisma/seed.js';
import {
  equipmentUkNames,
  exerciseCopy,
  muscleGroupUkNames,
} from '../../../prisma/seed-catalog-translations.js';
import { PrismaClient } from '../../../src/infra/database/generated/prisma/client.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Bilingual reference catalog seed (PostgreSQL)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    const url = process.env.TEST_DATABASE_URL;
    if (
      !url ||
      process.env.DATABASE_URL !== url ||
      process.env.NODE_ENV !== 'test' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
    ) {
      throw new Error(
        'Catalog seed integration requires an explicit disposable loopback test database',
      );
    }
    useTestDatabase();
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('has complete uk/en reference rows and preserves identities on repeat seed', async () => {
    const rollback = new Error('Rollback seed verification fixture');
    await expect(
      prisma.$transaction(
        async (tx) => {
          const exercises = await tx.exercise.findMany({
            where: { slug: { in: Object.keys(exerciseCopy) }, source: 'GLOBAL' },
            include: { translations: true },
            orderBy: { id: 'asc' },
          });
          const muscles = await tx.muscleGroup.findMany({
            where: { slug: { in: Object.keys(muscleGroupUkNames) } },
            include: { translations: true },
          });
          const equipment = await tx.equipment.findMany({
            where: { slug: { in: Object.keys(equipmentUkNames) } },
            include: { translations: true },
          });
          expect(exercises).toHaveLength(77);
          expect(muscles).toHaveLength(18);
          expect(equipment).toHaveLength(28);
          for (const row of exercises) {
            expect(row.translations.map((t) => t.locale).sort()).toEqual(['en', 'uk']);
            for (const t of row.translations) {
              expect(t.name.trim()).not.toBe('');
              expect(t.description?.trim()).toBeTruthy();
              expect(t.instructions?.trim()).toBeTruthy();
            }
          }
          for (const row of [...muscles, ...equipment]) {
            expect(row.translations.map((t) => t.locale).sort()).toEqual(['en', 'uk']);
            expect(row.translations.every((t) => Boolean(t.name.trim()))).toBe(true);
          }
          expect(exercises.find((row) => row.slug === 'barbell-bench-press')?.translations).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ locale: 'uk', name: 'Жим штанги лежачи' }),
              expect.objectContaining({ locale: 'en', name: 'Barbell Bench Press' }),
            ]),
          );
          const report = await seedCatalog(tx);
          expect(report.createdExercises).toBe(0);
          expect(report.createdTranslations).toEqual({
            exercises: 0,
            muscleGroups: 0,
            equipment: 0,
          });
          expect(report.incompleteExerciseTranslations).toBe(0);
          const repeated = await tx.exercise.findMany({
            where: { slug: { in: Object.keys(exerciseCopy) } },
            include: { translations: true },
            orderBy: { id: 'asc' },
          });
          const normalized = (rows: typeof exercises) =>
            rows.map((row) => ({
              ...row,
              translations: [...row.translations].sort((a, b) => a.locale.localeCompare(b.locale)),
            }));
          expect(normalized(repeated)).toEqual(normalized(exercises));
          throw rollback;
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBe(rollback);
  }, 40_000);

  it('backfills missing locales without replacing partial edits, archived or custom rows', async () => {
    const rollback = new Error('Rollback isolated catalog edge cases');
    await expect(
      prisma.$transaction(
        async (tx) => {
          const edited = await tx.exercise.findUniqueOrThrow({
            where: { slug: 'barbell-bench-press' },
          });
          const missing = await tx.exercise.findUniqueOrThrow({
            where: { slug: 'dumbbell-bench-press' },
          });
          const archived = await tx.exercise.findUniqueOrThrow({ where: { slug: 'push-up' } });
          const custom = await tx.exercise.findUniqueOrThrow({ where: { slug: 'plank' } });
          const muscle = await tx.muscleGroup.findUniqueOrThrow({ where: { slug: 'chest' } });
          const equipment = await tx.equipment.findUniqueOrThrow({ where: { slug: 'barbell' } });
          const owner = await tx.user.create({
            data: {
              email: `catalog-seed-${randomUUID()}@example.test`,
              passwordHash: 'fixture-hash',
              role: 'ATHLETE',
            },
          });
          await tx.exercise.update({
            where: { id: edited.id },
            data: { name: 'Edited canonical name' },
          });
          await tx.exerciseTranslation.update({
            where: { exerciseId_locale: { exerciseId: edited.id, locale: 'uk' } },
            data: { name: 'Редакційна назва', description: null, instructions: null },
          });
          await tx.exercise.update({ where: { id: archived.id }, data: { isArchived: true } });
          await tx.exercise.update({
            where: { id: custom.id },
            data: {
              source: 'ATHLETE_CUSTOM',
              createdById: owner.id,
              visibility: 'PRIVATE',
              name: 'Private custom name',
            },
          });
          await tx.exerciseTranslation.deleteMany({
            where: { exerciseId: { in: [missing.id, archived.id, custom.id] }, locale: 'uk' },
          });
          await tx.muscleGroupTranslation.update({
            where: { muscleGroupId_locale: { muscleGroupId: muscle.id, locale: 'uk' } },
            data: { name: 'Редакційна група' },
          });
          await tx.equipmentTranslation.delete({
            where: { equipmentId_locale: { equipmentId: equipment.id, locale: 'uk' } },
          });

          const report = await seedCatalog(tx);
          expect(report.createdExercises).toBe(0);
          expect(report.createdTranslations).toEqual({
            exercises: 1,
            muscleGroups: 0,
            equipment: 1,
          });
          expect(report.skippedArchived).toBe(1);
          expect(report.skippedCustom).toBe(1);
          expect(report.incompleteExerciseTranslations).toBe(1);
          expect(await tx.exercise.findUniqueOrThrow({ where: { id: edited.id } })).toMatchObject({
            name: 'Edited canonical name',
            id: edited.id,
          });
          expect(
            await tx.exerciseTranslation.findUniqueOrThrow({
              where: { exerciseId_locale: { exerciseId: edited.id, locale: 'uk' } },
            }),
          ).toMatchObject({ name: 'Редакційна назва', description: null, instructions: null });
          expect(
            await tx.exerciseTranslation.findUniqueOrThrow({
              where: { exerciseId_locale: { exerciseId: missing.id, locale: 'uk' } },
            }),
          ).toMatchObject({ name: 'Жим гантелей лежачи' });
          expect(await tx.exercise.findUniqueOrThrow({ where: { id: archived.id } })).toMatchObject(
            { isArchived: true },
          );
          expect(await tx.exercise.findUniqueOrThrow({ where: { id: custom.id } })).toMatchObject({
            source: 'ATHLETE_CUSTOM',
            name: 'Private custom name',
            createdById: owner.id,
          });
          expect(
            await tx.exerciseTranslation.count({
              where: { exerciseId: { in: [archived.id, custom.id] }, locale: 'uk' },
            }),
          ).toBe(0);
          expect(
            await tx.muscleGroupTranslation.findUniqueOrThrow({
              where: { muscleGroupId_locale: { muscleGroupId: muscle.id, locale: 'uk' } },
            }),
          ).toMatchObject({ name: 'Редакційна група' });
          expect(
            await tx.equipmentTranslation.findUniqueOrThrow({
              where: { equipmentId_locale: { equipmentId: equipment.id, locale: 'uk' } },
            }),
          ).toMatchObject({ name: 'Штанга' });
          expect((await seedCatalog(tx)).createdTranslations).toEqual({
            exercises: 0,
            muscleGroups: 0,
            equipment: 0,
          });
          throw rollback;
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBe(rollback);
  }, 40_000);
});
