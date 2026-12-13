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
])('Shared template application (HTTP + PostgreSQL): $mode', ({ candidate }) => {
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
          source: 'TRAINER_CUSTOM',
          createdById: ownerId,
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
        await prisma.workoutTemplateApplication.deleteMany({
          where: { share: { trainerId: { in: ids } } },
        });
        await prisma.workout.deleteMany({ where: { athleteId: { in: ids } } });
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

  const apply = '/v1/workouts/from-shared-template';
  const read = (id: string, token = otherToken) =>
    http()
      .get(shares + '/' + id + '/content')
      .set('Authorization', auth(token));
  const issue = async (body: object = content()) => {
    const source = await create(body);
    const res = await grant(source);
    expect(res.status).toBe(201);
    return {
      source,
      receipt: res.body,
      body: { shareId: res.body.id, expectedRevision: source.revision },
    };
  };
  const application = (body: object, key = randomUUID(), token = otherToken, path = apply) =>
    http().post(path).set('Authorization', auth(token)).set('Idempotency-Key', key).send(body);
  it('exposes only recipient prescription and creates one independent workout and audit on concurrent keyed application', async () => {
    const { source, receipt, body } = await issue({
      title: 'Shared session',
      notes: 'Trainer note',
      exercises: [
        { exerciseId, sets: [{ plannedReps: 8, plannedWeightKg: 62.5, targetRir: 0 }] },
        { exerciseId: privateId, sets: [{ plannedDurationSeconds: 60 }] },
      ],
    });
    await http()
      .get(shares + '/' + receipt.id + '/content')
      .set('Cookie', ownerCookie)
      .expect(404);
    const compare = compareAuthorizationResponses(app);
    for (const base of ['/template-shares', shares]) {
      await compare(
        () =>
          http()
            .get(base + '/' + receipt.id + '/content')
            .set('Authorization', auth(strangerToken)),
        404,
        'handler',
      );
      await compare(
        () =>
          http()
            .get(base + '/' + receipt.id + '/content')
            .set('Authorization', auth(otherToken)),
        200,
        'handler',
      );
    }
    await read(randomUUID()).expect(404);
    const preview = await read(receipt.id).expect('Cache-Control', 'no-store').expect(200);
    expect(preview.body).toEqual({
      shareId: receipt.id,
      revision: source.revision,
      title: source.template.title,
      notes: source.template.notes,
      exercises: source.template.exercises,
    });
    await http()
      .get(prefix + '/' + source.template.id)
      .set('Authorization', auth(otherToken))
      .expect(404);
    const key = randomUUID();
    const responses = await Promise.all([
      application(body, key),
      application(body, key, otherToken, '/workouts/from-shared-template'),
    ]);
    expect(responses.map((r) => r.status)).toEqual([201, 201]);
    const workout = responses[0]!.body;
    expect(responses[1]!.body.id).toBe(workout.id);
    expect(workout).toMatchObject({
      title: 'Shared session',
      notes: 'Trainer note',
      athleteId: otherId,
      createdById: otherId,
      status: 'PLANNED',
      programAssignmentId: null,
      programWorkoutId: null,
    });
    expect(workout.exercises[0].id).not.toBe(source.template.exercises[0].id);
    expect(workout.exercises[0].sets[0]).toMatchObject({
      plannedReps: 8,
      plannedWeightKg: '62.5',
      targetRir: 0,
      actualReps: null,
    });
    expect(workout.exercises[1].exerciseId).toBe(privateId);
    expect(
      await prisma.workoutTemplateApplication.findMany({ where: { shareId: receipt.id } }),
    ).toEqual([{ shareId: receipt.id, workoutId: workout.id, appliedAt: expect.any(Date) }]);
    await http()
      .delete(shares + '/' + receipt.id)
      .set('Authorization', auth())
      .expect(200);
    await read(receipt.id).expect(404);
    await application(body).expect(404);
    await application(body, key)
      .expect(201)
      .expect((res) => expect(res.body).toEqual(workout));
    await application({ ...body, expectedRevision: 'b'.repeat(64) }, key).expect(409);
    expect(await prisma.workoutTemplateApplication.count({ where: { shareId: receipt.id } })).toBe(
      1,
    );
  });
  it('fails closed for forged identity, stale revision, archived catalog and contested relationship', async () => {
    const { receipt, body } = await issue();
    await application(body, randomUUID(), strangerToken).expect(404);
    await application(body, randomUUID(), ownerToken).expect(404);
    await http().post(apply).set('Authorization', auth(otherToken)).send(body).expect(400);
    await application({ ...body, athleteId: strangerId }).expect(400);
    await application({ ...body, expectedRevision: 'b'.repeat(64) }).expect(404);
    await prisma.exercise.update({ where: { id: exerciseId }, data: { isArchived: true } });
    await read(receipt.id).expect(404);
    await application(body).expect(404);
    await prisma.exercise.update({ where: { id: exerciseId }, data: { isArchived: false } });
    await read(receipt.id).expect(200);
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "trainer_athletes" WHERE "id"=${relationshipId} FOR UPDATE`;
        await read(receipt.id).expect(404);
        await application(body).expect(404);
      },
      { timeout: 15000 },
    );
    expect(await prisma.workout.count({ where: { athleteId: otherId } })).toBe(0);
    expect(await prisma.workoutTemplateApplication.count({ where: { shareId: receipt.id } })).toBe(
      0,
    );
  });
  it('denies ended exact relationship even after reconnect, and denies revoked capability until restored', async () => {
    const { receipt, body } = await issue();
    await prisma.user.update({ where: { id: ownerId }, data: { role: 'ATHLETE' } });
    await read(receipt.id).expect(404);
    await application(body).expect(404);
    await prisma.user.update({ where: { id: ownerId }, data: { role: 'TRAINER' } });
    await read(receipt.id).expect(200);
    await prisma.trainerAthleteRelationship.update({
      where: { id: relationshipId },
      data: { status: 'TERMINATED', endedAt: new Date(), endedById: ownerId },
    });
    await prisma.trainerAthleteRelationship.create({
      data: { trainerId: ownerId, athleteId: otherId, initiatedById: ownerId, status: 'ACTIVE' },
    });
    await read(receipt.id).expect(404);
    await application(body).expect(404);
    expect(await prisma.workoutTemplateApplication.count({ where: { shareId: receipt.id } })).toBe(
      0,
    );
  });
  it('denies new application after source mutation while preserving created history', async () => {
    const { source, receipt, body } = await issue();
    const workout = await application(body).expect(201);
    await http()
      .patch(prefix + '/' + source.template.id)
      .set('Authorization', auth())
      .send({ ...content(), title: 'New title', expectedRevision: source.revision })
      .expect(200);
    await read(receipt.id).expect(404);
    await application(body).expect(404);
    const history = await http()
      .get('/v1/workouts/' + workout.body.id)
      .set('Authorization', auth(otherToken))
      .expect(200);
    expect(history.body).toEqual(workout.body);
    expect(await prisma.workoutTemplateApplication.count({ where: { shareId: receipt.id } })).toBe(
      1,
    );
  });
});
