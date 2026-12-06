import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaModule, PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Workout template sharing schema (PostgreSQL)', () => {
  let app: INestApplication, prisma: PrismaService;
  let trainerId: string, athleteId: string, otherId: string;
  let relationshipId: string, templateId: string, foreignTemplateId: string;
  const revision = 'a'.repeat(64);
  const receipt = () => ({ trainerId, athleteId, relationshipId, templateId, revision });
  beforeAll(async () => {
    useTestDatabase();
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    trainerId = (
      await prisma.user.create({
        data: { email: randomUUID() + '@example.test', passwordHash: 'test-hash', role: 'TRAINER' },
      })
    ).id;
    athleteId = (
      await prisma.user.create({
        data: { email: randomUUID() + '@example.test', passwordHash: 'test-hash' },
      })
    ).id;
    otherId = (
      await prisma.user.create({
        data: { email: randomUUID() + '@example.test', passwordHash: 'test-hash', role: 'TRAINER' },
      })
    ).id;
    relationshipId = (
      await prisma.trainerAthleteRelationship.create({
        data: { trainerId, athleteId, initiatedById: trainerId, status: 'ACTIVE' },
      })
    ).id;
    templateId = (
      await prisma.workoutTemplate.create({
        data: { ownerId: trainerId, title: 'Reviewed workout', sortOrder: 0 },
      })
    ).id;
    foreignTemplateId = (
      await prisma.workoutTemplate.create({
        data: { ownerId: otherId, title: 'Foreign workout', sortOrder: 0 },
      })
    ).id;
  }, 20000);
  afterAll(async () => {
    try {
      if (prisma) {
        const ids = [trainerId, athleteId, otherId].filter(Boolean);
        await prisma.workoutTemplateShare.deleteMany({ where: { trainerId: { in: ids } } });
        await prisma.workoutTemplate.deleteMany({ where: { ownerId: { in: ids } } });
        await prisma.trainerAthleteRelationship.deleteMany({ where: { trainerId: { in: ids } } });
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      await app?.close();
    }
  }, 20000);
  it('binds template ownership and both participants to the exact relationship', async () => {
    for (const data of [
      { ...receipt(), templateId: foreignTemplateId },
      { ...receipt(), athleteId: otherId },
      { ...receipt(), trainerId: otherId, templateId: foreignTemplateId },
      { ...receipt(), relationshipId: randomUUID() },
    ]) {
      await expect(prisma.workoutTemplateShare.create({ data })).rejects.toMatchObject({
        code: 'P2003',
      });
    }
    const created = await prisma.workoutTemplateShare.create({ data: receipt() });
    expect(created).toMatchObject({ ...receipt(), revokedAt: null, revokedById: null });
    await expect(prisma.workoutTemplateShare.create({ data: receipt() })).rejects.toMatchObject({
      code: 'P2002',
    });
    await expect(
      prisma.workoutTemplate.delete({ where: { id: templateId } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      prisma.trainerAthleteRelationship.delete({ where: { id: relationshipId } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      prisma.workoutTemplateShare.update({
        where: { id: created.id },
        data: { revokedAt: new Date() },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.workoutTemplateShare.update({
        where: { id: created.id },
        data: { revokedById: athleteId },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.workoutTemplateShare.update({
        where: { id: created.id },
        data: { revokedAt: new Date(), revokedById: otherId },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.workoutTemplateShare.update({
        where: { id: created.id },
        data: { revokedAt: new Date(created.grantedAt.getTime() - 1), revokedById: athleteId },
      }),
    ).rejects.toThrow();
    const revoked = await prisma.workoutTemplateShare.update({
      where: { id: created.id },
      data: { revokedAt: new Date(), revokedById: athleteId },
    });
    expect(revoked.revokedById).toBe(athleteId);
    expect(revoked.revokedAt!.getTime()).toBeGreaterThanOrEqual(created.grantedAt.getTime());
  });
  it('preserves audit receipts on regrant and distinguishes a subsequent relationship', async () => {
    await expect(
      prisma.workoutTemplateShare.create({ data: { ...receipt(), revision: 'A'.repeat(64) } }),
    ).rejects.toThrow();
    await expect(
      prisma.workoutTemplateShare.create({ data: { ...receipt(), revision: 'invalid' } }),
    ).rejects.toThrow();
    const regrant = await prisma.workoutTemplateShare.create({
      data: { ...receipt(), revision: 'b'.repeat(64) },
    });
    expect(await prisma.workoutTemplateShare.count({ where: { templateId, relationshipId } })).toBe(
      2,
    );
    await prisma.trainerAthleteRelationship.update({
      where: { id: relationshipId },
      data: { status: 'TERMINATED', endedAt: new Date(), endedById: trainerId },
    });
    const next = await prisma.trainerAthleteRelationship.create({
      data: { trainerId, athleteId, initiatedById: trainerId, status: 'ACTIVE' },
    });
    const newShare = await prisma.workoutTemplateShare.create({
      data: { ...receipt(), relationshipId: next.id, revision: 'b'.repeat(64) },
    });
    expect(newShare.relationshipId).not.toBe(regrant.relationshipId);
    expect(await prisma.workoutTemplateShare.count({ where: { templateId } })).toBe(3);
    // DB integrity alone does not determine effective access. The prior receipt
    // remains for audit; future authorization must require ACTIVE exact relation.
    const prior = await prisma.workoutTemplateShare.findUniqueOrThrow({
      where: { id: regrant.id },
      include: { relationship: true },
    });
    expect(prior.relationship.status).toBe('TERMINATED');
  });
});
