import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { enableUriVersioning } from '../../../src/common/http/uri-versioning.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Workout creation from templates (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication, prisma: PrismaService;
  let ownerId: string, otherId: string, ownerToken: string, otherToken: string, ownerCookie: string;
  let exerciseId: string, privateId: string, foreignExerciseId: string, archivedExerciseId: string;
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
      throw new Error('Residual authorization rehearsal requires disposable loopback PostgreSQL');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());
    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    const hash = await app.get(PasswordHasher).hash(password);
    const owner = await prisma.user.create({
      data: { email: randomUUID() + '@example.test', passwordHash: hash, role: 'ATHLETE' },
    });
    const other = await prisma.user.create({
      data: { email: randomUUID() + '@example.test', passwordHash: hash, role: 'TRAINER' },
    });
    ownerId = owner.id;
    otherId = other.id;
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
        const ids = [ownerId, otherId].filter(Boolean);
        await prisma.workout.deleteMany({ where: { athleteId: { in: ids } } });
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

  const content = () => ({
    title: 'Original workout',
    notes: 'Saved template note',
    exercises: [
      {
        exerciseId,
        notes: 'Original exercise note',
        sets: [
          {
            setType: 'WARMUP',
            plannedReps: 8,
            plannedWeightKg: 62.5,
            targetRpe: 8.5,
            targetRir: 0,
            restSeconds: 0,
            notes: 'Original set note',
          },
        ],
      },
      { exerciseId: privateId, sets: [{ plannedDurationSeconds: 60 }] },
    ],
  });
  const apply = '/v1/workouts/from-template';
  const createTemplate = async (body: object = content()) =>
    (await http().post(prefix).set('Authorization', auth()).send(body).expect(201)).body;
  it('creates independent planned snapshots and reconciles concurrent requests across route versions', async () => {
    const source = await createTemplate();
    const body = {
      templateId: source.template.id,
      expectedRevision: source.revision,
      scheduledAt: '2027-01-01T10:00:00.000Z',
    };
    const key = randomUUID();
    const results = await Promise.all(
      [apply, '/workouts/from-template'].map((path) =>
        http().post(path).set('Authorization', auth()).set('Idempotency-Key', key).send(body),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    const workout = results[0]!.body;
    expect(results[1]!.body.id).toBe(workout.id);
    expect(workout).toMatchObject({
      title: 'Original workout',
      notes: 'Saved template note',
      status: 'PLANNED',
      scheduledAt: body.scheduledAt,
      programAssignmentId: null,
      programWorkoutId: null,
      athleteId: ownerId,
      createdById: ownerId,
    });
    expect(workout).not.toHaveProperty('idempotencyKey');
    expect(workout.exercises).toHaveLength(2);
    expect(workout.exercises[0].id).not.toBe(source.template.exercises[0].id);
    expect(workout.exercises[0].sets[0].id).not.toBe(source.template.exercises[0].sets[0].id);
    expect(workout.exercises[0]).toMatchObject({
      exerciseId,
      exerciseNameSnapshot: source.template.exercises[0].exerciseNameSnapshot,
      exerciseTypeSnapshot: 'STRENGTH',
      sortOrder: 0,
      notes: 'Original exercise note',
      sets: [
        {
          setNumber: 1,
          setType: 'WARMUP',
          plannedReps: 8,
          plannedWeightKg: '62.5',
          targetRpe: '8.5',
          targetRir: 0,
          restSeconds: 0,
          notes: 'Original set note',
          actualReps: null,
          actualWeightKg: null,
        },
      ],
    });
    expect(await prisma.workout.count({ where: { athleteId: ownerId, idempotencyKey: key } })).toBe(
      1,
    );
    // Update the mutable template and then archive it. The old workout and its
    // keyed replay remain independent of the source.
    const updated = await http()
      .patch(prefix + '/' + body.templateId)
      .set('Authorization', auth())
      .send({
        ...content(),
        title: 'Updated template',
        expectedRevision: body.expectedRevision,
        exercises: [{ exerciseId, sets: [{ plannedReps: 12 }] }],
      })
      .expect(200);
    await http()
      .post(apply)
      .set('Authorization', auth())
      .set('Idempotency-Key', randomUUID())
      .send(body)
      .expect(409);
    await http()
      .delete(prefix + '/' + body.templateId + '?expectedRevision=' + updated.body.revision)
      .set('Authorization', auth())
      .expect(200);
    const replay = await http()
      .post(apply)
      .set('Authorization', auth())
      .set('Idempotency-Key', key)
      .send(body)
      .expect(201);
    expect(replay.body).toEqual(workout);
    const saved = await http()
      .get('/v1/workouts/' + workout.id)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(saved.body).toEqual(workout);
    await http()
      .post(apply)
      .set('Authorization', auth())
      .set('Idempotency-Key', key)
      .send({ ...body, scheduledAt: null })
      .expect(409);
    await http()
      .post('/v1/workouts')
      .set('Authorization', auth())
      .set('Idempotency-Key', key)
      .send({ title: 'Manual workout', exercises: [{ exerciseId, sets: [{ plannedReps: 8 }] }] })
      .expect(409);
  });
  it('rejects missing keys, foreign sources, incomplete prescriptions and stale catalog access without inserts', async () => {
    const source = await createTemplate();
    const body = { templateId: source.template.id, expectedRevision: source.revision };
    const before = await prisma.workout.count({ where: { athleteId: ownerId } });
    await http().post(apply).send(body).expect(401);
    await http().post(apply).set('Authorization', auth()).send(body).expect(400);
    await http()
      .post(apply)
      .set('Authorization', auth())
      .set('Idempotency-Key', 'short')
      .send(body)
      .expect(400);
    await http()
      .post(apply)
      .set('Authorization', auth(otherToken))
      .set('Idempotency-Key', randomUUID())
      .send(body)
      .expect(404);
    await http()
      .post(apply)
      .set('Authorization', auth())
      .set('Idempotency-Key', randomUUID())
      .send({ ...body, athleteId: otherId })
      .expect(400);
    for (const input of [
      { title: 'Empty template', exercises: [] },
      { title: 'No sets', exercises: [{ exerciseId, sets: [] }] },
    ]) {
      const invalid = await createTemplate(input);
      await http()
        .post(apply)
        .set('Authorization', auth())
        .set('Idempotency-Key', randomUUID())
        .send({ templateId: invalid.template.id, expectedRevision: invalid.revision })
        .expect(400);
    }
    await prisma.exercise.update({ where: { id: exerciseId }, data: { isArchived: true } });
    try {
      await http()
        .post(apply)
        .set('Authorization', auth())
        .set('Idempotency-Key', randomUUID())
        .send(body)
        .expect(400);
    } finally {
      await prisma.exercise.update({ where: { id: exerciseId }, data: { isArchived: false } });
    }
    expect(await prisma.workout.count({ where: { athleteId: ownerId } })).toBe(before);
  });
});
