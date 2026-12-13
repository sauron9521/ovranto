import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { enableUriVersioning } from '../../../src/common/http/uri-versioning.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { compareAuthorizationResponses } from '../auth/authorization-http-parity.js';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Template share metadata API (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication, prisma: PrismaService;
  let ownerId: string, otherId: string, ownerToken: string, otherToken: string, ownerCookie: string;
  let exerciseId: string, privateId: string, foreignExerciseId: string, archivedExerciseId: string;
  let relationshipId: string, strangerId: string, strangerToken: string;
  const password = 'StrongPassword123!';
  const prefix = '/v1/workout-templates';
  const http = () => request(app.getHttpServer());
  const auth = (token = ownerToken) => 'Bearer ' + token;
  beforeEach(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Template authorization rehearsal requires disposable loopback PostgreSQL');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());
    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    const hash = await app.get(PasswordHasher).hash(password);
    const owner = await prisma.user.create({
      data: { email: randomUUID() + '@example.test', passwordHash: hash, role: 'TRAINER' },
    });
    const other = await prisma.user.create({
      data: { email: randomUUID() + '@example.test', passwordHash: hash, role: 'ATHLETE' },
    });
    ownerId = owner.id;
    otherId = other.id;
    const stranger = await prisma.user.create({
      data: { email: randomUUID() + '@example.test', passwordHash: hash },
    });
    strangerId = stranger.id;
    relationshipId = (
      await prisma.trainerAthleteRelationship.create({
        data: { trainerId: ownerId, athleteId: otherId, initiatedById: ownerId, status: 'ACTIVE' },
      })
    ).id;
    strangerToken = String(
      (await http().post('/auth/token').send({ email: stranger.email, password }).expect(200)).body
        .accessToken,
    );
    exerciseId = (
      await prisma.exercise.create({
        data: { name: 'Global ' + randomUUID(), source: 'GLOBAL', exerciseType: 'STRENGTH' },
      })
    ).id;
    privateId = (
      await prisma.exercise.create({
        data: {
          name: 'Own ' + randomUUID(),
          source: 'ATHLETE_CUSTOM',
          createdById: ownerId,
          visibility: 'PRIVATE',
          exerciseType: 'CARDIO',
        },
      })
    ).id;
    foreignExerciseId = (
      await prisma.exercise.create({
        data: {
          name: 'Foreign ' + randomUUID(),
          source: 'ATHLETE_CUSTOM',
          createdById: otherId,
          visibility: 'PRIVATE',
          exerciseType: 'STRENGTH',
        },
      })
    ).id;
    archivedExerciseId = (
      await prisma.exercise.create({
        data: {
          name: 'Archived ' + randomUUID(),
          source: 'GLOBAL',
          isArchived: true,
          exerciseType: 'STRENGTH',
        },
      })
    ).id;

    const first = await http()
      .post('/auth/token')
      .send({ email: owner.email, password })
      .expect(200);
    const second = await http()
      .post('/auth/token')
      .send({ email: other.email, password })
      .expect(200);
    ownerToken = String(first.body.accessToken);
    otherToken = String(second.body.accessToken);
    const session = await http()
      .post('/auth/login')
      .send({ email: owner.email, password })
      .expect(200);
    const raw = session.headers['set-cookie'];
    ownerCookie =
      (Array.isArray(raw) ? raw : [raw])
        .map((value: string) => value.split(';')[0] ?? '')
        .find((value: string) => value.startsWith('__Host-sid=')) ?? '';
    expect(ownerCookie).not.toBe('');
  }, 30000);
  afterEach(async () => {
    try {
      if (prisma) {
        const ids = [ownerId, otherId, strangerId].filter(Boolean);
        await prisma.workoutTemplateShare.deleteMany({ where: { trainerId: { in: ids } } });
        await prisma.trainerAthleteRelationship.deleteMany({ where: { trainerId: { in: ids } } });
        await prisma.workoutTemplate.deleteMany({ where: { ownerId: { in: ids } } });
        await prisma.templateFolder.deleteMany({ where: { ownerId: { in: ids } } });
        await prisma.exercise.deleteMany({
          where: {
            id: {
              in: [exerciseId, privateId, foreignExerciseId, archivedExerciseId].filter(Boolean),
            },
          },
        });
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      await app?.close();
    }
  }, 20000);

  const shares = '/v1/template-shares';
  const content = () => ({
    title: 'Reviewed template',
    exercises: [{ exerciseId, sets: [{ plannedReps: 8 }] }],
  });
  const create = async (body: object = content()) =>
    (await http().post(prefix).set('Authorization', auth()).send(body).expect(201)).body;
  const grant = async (source: { template: { id: string }; revision: string }) =>
    http()
      .post(shares)
      .set('Authorization', auth())
      .send({ templateId: source.template.id, relationshipId, expectedRevision: source.revision });
  it('issues only owned reviewed grants, scopes metadata and supports either party revoking', async () => {
    const source = await create();
    const body = {
      templateId: source.template.id,
      relationshipId,
      expectedRevision: source.revision,
    };
    await http().post(shares).send(body).expect(401);
    const compare = compareAuthorizationResponses(app);
    for (const base of ['/template-shares', shares]) {
      await compare(
        () => http().post(base).set('Authorization', auth(strangerToken)).send(body),
        404,
        'handler',
      );
      await compare(
        () =>
          http()
            .post(base)
            .set('Authorization', auth())
            .send({ ...body, athleteId: strangerId }),
        400,
        'handler',
      );
    }
    expect(
      await prisma.workoutTemplateShare.count({ where: { templateId: source.template.id } }),
    ).toBe(0);
    const issued = await grant(source).then((res) => {
      expect(res.status).toBe(201);
      return res.body;
    });
    expect(issued).toMatchObject({
      trainerId: ownerId,
      athleteId: otherId,
      revision: source.revision,
      revokedAt: null,
      revokedById: null,
    });
    expect(issued).not.toHaveProperty('template');
    const duplicate = await grant(source);
    expect(duplicate.status).toBe(409);
    const own = await http()
      .get('/template-shares?direction=issued')
      .set('Cookie', ownerCookie)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(own.body.data).toEqual([issued]);
    const received = await http()
      .get(shares + '?direction=received')
      .set('Authorization', auth(otherToken))
      .expect(200);
    expect(received.body.data).toEqual([issued]);
    expect(
      (
        await http()
          .get(shares + '?direction=received')
          .set('Authorization', auth(strangerToken))
          .expect(200)
      ).body.data,
    ).toEqual([]);
    await http()
      .get(prefix + '/' + source.template.id)
      .set('Authorization', auth(otherToken))
      .expect(404);
    await http()
      .delete(shares + '/' + issued.id)
      .set('Authorization', auth(strangerToken))
      .expect(404);
    const revoked = await http()
      .delete(shares + '/' + issued.id)
      .set('Authorization', auth(otherToken))
      .expect(200);
    expect(revoked.body.revokedById).toBe(otherId);
    const replay = await http()
      .delete(shares + '/' + issued.id)
      .set('Authorization', auth())
      .expect(200);
    expect(replay.body).toEqual(revoked.body);
    const next = await grant(source);
    expect(next.status).toBe(201);
    expect(next.body.id).not.toBe(issued.id);
  });
  it('invalidates prior receipts in the same transaction as content changes, moves and archive', async () => {
    const source = await create();
    const old = await grant(source);
    expect(old.status).toBe(201);
    const invalid = await http()
      .patch(prefix + '/' + source.template.id)
      .set('Authorization', auth())
      .send({
        ...content(),
        expectedRevision: source.revision,
        exercises: [{ exerciseId: foreignExerciseId, sets: [] }],
      })
      .expect(400);
    expect(invalid.status).toBe(400);
    expect(
      (await prisma.workoutTemplateShare.findUniqueOrThrow({ where: { id: old.body.id } }))
        .revokedAt,
    ).toBeNull();
    const updated = await http()
      .patch(prefix + '/' + source.template.id)
      .set('Authorization', auth())
      .send({ ...content(), title: 'Updated', expectedRevision: source.revision })
      .expect(200);
    expect(
      await prisma.workoutTemplateShare.findUniqueOrThrow({ where: { id: old.body.id } }),
    ).toMatchObject({ revokedAt: expect.any(Date), revokedById: ownerId });
    expect((await grant(source)).status).toBe(409);
    const next = await grant(updated.body);
    expect(next.status).toBe(201);
    const folder = await prisma.templateFolder.create({
      data: { ownerId, name: 'Folder', sortOrder: 0 },
    });
    const moved = await http()
      .patch(prefix + '/' + source.template.id + '/move')
      .set('Authorization', auth())
      .send({ folderId: folder.id, expectedRevision: updated.body.revision })
      .expect(200);
    expect(
      (await prisma.workoutTemplateShare.findUniqueOrThrow({ where: { id: next.body.id } }))
        .revokedAt,
    ).not.toBeNull();
    const final = await grant(moved.body);
    expect(final.status).toBe(201);
    await http()
      .delete(prefix + '/' + source.template.id + '?expectedRevision=' + moved.body.revision)
      .set('Authorization', auth())
      .expect(200);
    expect(
      (await prisma.workoutTemplateShare.findUniqueOrThrow({ where: { id: final.body.id } }))
        .revokedAt,
    ).not.toBeNull();
  });
  it('rejects private or incomplete prescriptions, stale relationships and contested locks', async () => {
    const source = await create();
    const privateSource = await create({
      title: 'Private',
      exercises: [{ exerciseId: privateId, sets: [{}] }],
    });
    expect((await grant(privateSource)).status).toBe(400);
    const empty = await create({ title: 'Empty', exercises: [] });
    expect((await grant(empty)).status).toBe(400);
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "trainer_athletes" WHERE "id"=${relationshipId} FOR UPDATE`;
        expect((await grant(source)).status).toBe(409);
      },
      { timeout: 15000 },
    );
    const current = await grant(source);
    expect(current.status).toBe(201);
    await prisma.trainerAthleteRelationship.update({
      where: { id: relationshipId },
      data: { status: 'TERMINATED', endedAt: new Date(), endedById: ownerId },
    });
    expect((await grant(source)).status).toBe(404);
    const revoked = await http()
      .delete(shares + '/' + current.body.id)
      .set('Authorization', auth(otherToken))
      .expect(200);
    expect(revoked.body.revokedById).toBe(otherId);
  });
  it('revokes receipts for a real reorder, but not a no-op', async () => {
    const first = await create(),
      second = await create();
    const receipt = await grant(first);
    expect(receipt.status).toBe(201);
    const ids = [first.template.id, second.template.id];
    await http()
      .patch(prefix + '/reorder')
      .set('Authorization', auth())
      .send({ folderId: null, expectedIds: ids, templateIds: ids })
      .expect(200);
    expect(
      (await prisma.workoutTemplateShare.findUniqueOrThrow({ where: { id: receipt.body.id } }))
        .revokedAt,
    ).toBeNull();
    await http()
      .patch(prefix + '/reorder')
      .set('Authorization', auth())
      .send({ folderId: null, expectedIds: ids, templateIds: [...ids].reverse() })
      .expect(200);
    expect(
      (await prisma.workoutTemplateShare.findUniqueOrThrow({ where: { id: receipt.body.id } }))
        .revokedAt,
    ).not.toBeNull();
  });
});
