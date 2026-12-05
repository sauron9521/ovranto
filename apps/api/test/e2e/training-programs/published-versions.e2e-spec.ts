import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';

import { PasswordHasher } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';

import { AppModule } from '../../../src/app.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Published training program versions (HTTP + PostgreSQL)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  const userIds: string[] = [];
  const programIds: string[] = [];
  const password = 'PublishedVersions123!';
  let ownerCookie: string;
  let otherTrainerCookie: string;
  let athleteCookie: string;
  let emptyProgramId: string;
  let oneVersionProgramId: string;
  let largeProgramId: string;
  let relationshipId: string;

  const publishedPath = (programId: string) => `/training-programs/${programId}/published-versions`;

  beforeAll(async () => {
    useTestDatabase();
    const moduleRef = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), AppModule],
    })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();

    prisma = app.get(PrismaService);
    const passwordHash = await app.get(PasswordHasher).hash(password);
    const http = request(app.getHttpServer());

    async function createSignedInUser(role: 'TRAINER' | 'ATHLETE') {
      const email = `published-versions-${randomUUID()}@example.test`;
      const { id } = await prisma.user.create({ data: { email, passwordHash, role } });
      userIds.push(id);
      const login = await http.post('/auth/login').send({ email, password }).expect(200);
      const header: string[] | string | undefined = login.headers['set-cookie'];
      const cookies = typeof header === 'string' ? [header] : (header ?? []);
      const session = cookies.find((value) => value.startsWith('__Host-sid='));
      if (!session) throw new Error('Session cookie was not set');
      return { id, cookie: session.split(';', 1)[0]! };
    }

    const owner = await createSignedInUser('TRAINER');
    ownerCookie = owner.cookie;
    otherTrainerCookie = (await createSignedInUser('TRAINER')).cookie;
    const athlete = await createSignedInUser('ATHLETE');
    athleteCookie = athlete.cookie;
    const relationship = await prisma.trainerAthleteRelationship.create({
      data: {
        trainerId: owner.id,
        athleteId: athlete.id,
        initiatedById: owner.id,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    relationshipId = relationship.id;

    async function createProgram(publishedCount: number) {
      const { id } = await prisma.trainingProgram.create({
        data: {
          trainerId: owner.id,
          status: publishedCount > 0 ? 'PUBLISHED' : 'DRAFT',
          versions: {
            create: [
              ...Array.from({ length: publishedCount }, (_, index) => ({
                version: index + 1,
                title: `Published version ${index + 1}`,
                status: 'PUBLISHED' as const,
                publishedAt: new Date(),
              })),
              { version: publishedCount + 1, title: 'Private draft', status: 'DRAFT' },
            ],
          },
        },
      });
      programIds.push(id);
      return id;
    }

    emptyProgramId = await createProgram(0);
    oneVersionProgramId = await createProgram(1);
    largeProgramId = await createProgram(41);
  }, 30_000);

  afterAll(async () => {
    try {
      if (programIds.length) {
        await prisma.trainingProgramAssignment.deleteMany({
          where: { version: { programId: { in: programIds } } },
        });
        await prisma.trainingProgramVersion.deleteMany({
          where: { programId: { in: programIds } },
        });
        await prisma.trainingProgram.deleteMany({ where: { id: { in: programIds } } });
      }
      if (relationshipId) {
        await prisma.trainerAthleteRelationship.deleteMany({ where: { id: relationshipId } });
      }
      if (userIds.length) {
        await prisma.outboxEvent.deleteMany({ where: { actorUserId: { in: userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } finally {
      await app?.close();
    }
  }, 20_000);

  it('preserves program and version read contracts across legacy and v1 URIs', async () => {
    const version = await prisma.trainingProgramVersion.findFirstOrThrow({
      where: { programId: oneVersionProgramId, status: 'PUBLISHED' },
      select: { id: true },
    });
    const http = request(app!.getHttpServer());
    for (const path of [
      '/training-programs',
      '/training-programs/' + oneVersionProgramId,
      '/training-programs/' + oneVersionProgramId + '/versions',
      publishedPath(oneVersionProgramId),
      '/training-programs/' + oneVersionProgramId + '/versions/' + version.id,
    ]) {
      const legacy = await http.get(path).set('Cookie', ownerCookie).expect(200);
      const versioned = await http
        .get('/v1' + path)
        .set('Cookie', ownerCookie)
        .expect(200);
      expect(versioned.body).toEqual(legacy.body);
      expect(versioned.headers['cache-control']).toBe('no-store');
      await http.get('/v1' + path).expect(401);
      await http
        .get('/v2' + path)
        .set('Cookie', ownerCookie)
        .expect(404);
    }
    const detail = '/v1/training-programs/' + oneVersionProgramId;
    await http.get(detail).set('Cookie', otherTrainerCookie).expect(404);
    await http.get(detail).set('Cookie', athleteCookie).expect(403);
    await http
      .get('/v1' + publishedPath(oneVersionProgramId))
      .set('Cookie', ownerCookie)
      .query({ limit: 0 })
      .expect(400);
    await http.post('/v2/training-programs').set('Cookie', ownerCookie).expect(404);
  });

  it.each([
    { name: 'legacy', prefix: '', otherPrefix: '/v1' },
    { name: 'v1', prefix: '/v1', otherPrefix: '' },
  ])(
    'edits, publishes, assigns and archives through the $name URIs',
    async ({ prefix, otherPrefix }) => {
      const http = request(app!.getHttpServer());
      const base = '/training-programs';
      const post = (path: string, body?: object) =>
        http
          .post(prefix + path)
          .set('Cookie', ownerCookie)
          .send(body);
      const patch = (path: string, body: object) =>
        http
          .patch(prefix + path)
          .set('Cookie', ownerCookie)
          .send(body);
      const remove = (path: string) => http.delete(prefix + path).set('Cookie', ownerCookie);
      const createBody = { title: 'Four-week strength plan', durationWeeks: 4 };

      await http
        .post(prefix + base)
        .send(createBody)
        .expect(401);
      await http
        .post(prefix + base)
        .set('Cookie', ownerCookie)
        .set('Origin', 'https://untrusted.example.test')
        .send(createBody)
        .expect(401);
      const { body: program } = await post(base, createBody)
        .expect('Cache-Control', 'no-store')
        .expect(201);
      expect(program.status).toBe('DRAFT');
      programIds.push(program.id);
      const programPath = base + '/' + String(program.id);
      const versionPath = programPath + '/versions/' + String(program.versions[0].id);

      await http
        .patch(prefix + versionPath)
        .set('Cookie', otherTrainerCookie)
        .send({ title: 'Foreign title' })
        .expect(404);
      expect(
        (await patch(versionPath, { title: 'Updated strength plan' }).expect(200)).body.title,
      ).toBe('Updated strength plan');
      const workouts = versionPath + '/workouts';
      const firstWorkout = (
        await post(workouts, { title: 'Upper body', weekNumber: 1, dayNumber: 1 }).expect(201)
      ).body.workouts[0];
      const secondWorkout = (
        await post(workouts, { title: 'Extra workout', weekNumber: 1, dayNumber: 2 }).expect(201)
      ).body.workouts[1];
      const workout = workouts + '/' + String(firstWorkout.id);
      expect(
        (await patch(workout, { title: 'Upper body and core' }).expect(200)).body.workouts[0].title,
      ).toBe('Upper body and core');
      expect(
        (await remove(workouts + '/' + String(secondWorkout.id)).expect(200)).body.workouts,
      ).toHaveLength(1);

      const library = await prisma.exercise.findMany({
        where: { source: 'GLOBAL', exerciseType: 'STRENGTH', isArchived: false },
        orderBy: { id: 'asc' },
        select: { id: true },
        take: 2,
      });
      expect(library).toHaveLength(2);
      const exercises = workout + '/exercises';
      const firstExercise = (await post(exercises, { exerciseId: library[0]!.id }).expect(201)).body
        .workouts[0].exercises[0];
      const extraExercise = (await post(exercises, { exerciseId: library[1]!.id }).expect(201)).body
        .workouts[0].exercises[1];
      const exercise = exercises + '/' + String(firstExercise.id);
      const reordered = await patch(exercises + '/reorder', {
        exerciseIds: [extraExercise.id, firstExercise.id],
      }).expect(200);
      expect(reordered.body.workouts[0].exercises).toMatchObject([
        { id: extraExercise.id, sortOrder: 0 },
        { id: firstExercise.id, sortOrder: 1 },
      ]);
      await remove(exercises + '/' + String(extraExercise.id)).expect(200);
      const noted = await patch(exercise, { notes: 'Keep the movement controlled' }).expect(200);
      expect(noted.body.workouts[0].exercises).toMatchObject([
        { id: firstExercise.id, notes: 'Keep the movement controlled' },
      ]);

      const sets = exercise + '/sets';
      const firstSet = (await post(sets, { plannedReps: 8 }).expect(201)).body.workouts[0]
        .exercises[0].sets[0];
      const extraSet = (await post(sets, { plannedReps: 6 }).expect(201)).body.workouts[0]
        .exercises[0].sets[1];
      const orderedSets = await patch(sets + '/reorder', {
        setIds: [extraSet.id, firstSet.id],
      }).expect(200);
      expect(orderedSets.body.workouts[0].exercises[0].sets).toMatchObject([
        { id: extraSet.id, setNumber: 1 },
        { id: firstSet.id, setNumber: 2 },
      ]);
      await remove(sets + '/' + String(extraSet.id)).expect(200);
      const edited = await patch(sets + '/' + String(firstSet.id), { plannedReps: 10 }).expect(200);
      expect(edited.body.workouts[0].exercises[0].sets).toMatchObject([
        { id: firstSet.id, setNumber: 2, plannedReps: 10 },
      ]);
      await http
        .get(otherPrefix + versionPath)
        .set('Cookie', ownerCookie)
        .expect(200, edited.body);

      const published = await post(versionPath + '/publish').expect(200);
      expect(published.body.status).toBe('PUBLISHED');
      await http
        .patch(otherPrefix + versionPath)
        .set('Cookie', ownerCookie)
        .send({ title: 'Immutable version' })
        .expect(409);
      const drafts = programPath + '/versions/drafts';
      const nextDraft = await post(drafts).expect(201);
      expect(nextDraft.body).toMatchObject({
        version: 2,
        status: 'DRAFT',
        workouts: [{ exercises: [{ sets: [{ plannedReps: 10 }] }] }],
      });
      await http
        .post(otherPrefix + drafts)
        .set('Cookie', ownerCookie)
        .expect(409);

      const assignments = versionPath + '/assignments';
      const assign = () => post(assignments, { trainerAthleteId: relationshipId }).expect(201);
      const active = await assign();
      expect(active.body.status).toBe('ACTIVE');
      const assignment = base + '/assignments/' + String(active.body.id);
      await http
        .post(otherPrefix + assignments)
        .set('Cookie', ownerCookie)
        .send({ trainerAthleteId: relationshipId })
        .expect(409);
      await post(assignment + '/complete').expect(403);
      const complete = await http
        .post(prefix + assignment + '/complete')
        .set('Cookie', athleteCookie)
        .expect(200);
      expect(complete.body.status).toBe('COMPLETED');
      await http
        .post(otherPrefix + assignment + '/complete')
        .set('Cookie', athleteCookie)
        .expect(409);
      await http
        .get(otherPrefix + assignment)
        .set('Cookie', athleteCookie)
        .expect(200)
        .expect(({ body }) => expect(body.status).toBe('COMPLETED'));

      const secondAssignment = await assign();
      const cancel = await post(
        base + '/assignments/' + String(secondAssignment.body.id) + '/cancel',
        { reason: 'Rescheduled' },
      ).expect(200);
      expect(cancel.body).toMatchObject({ status: 'CANCELLED', endReason: 'Rescheduled' });
      expect((await remove(programPath).expect(200)).body.status).toBe('ARCHIVED');
    },
    30_000,
  );

  it('returns empty and one-version terminal pages and excludes the current draft', async () => {
    const http = request(app!.getHttpServer());
    const empty = await http
      .get(publishedPath(emptyProgramId))
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(empty.body).toEqual({ data: [], nextBeforeVersion: null });

    const single = await http
      .get(publishedPath(oneVersionProgramId))
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(single.body).toEqual({
      data: [expect.objectContaining({ version: 1, status: 'PUBLISHED' })],
      nextBeforeVersion: null,
    });
    expect(single.body.data[0]).not.toHaveProperty('workouts');
  });

  it('paginates 41 publications without duplicates and ends a page with exactly 40', async () => {
    const ownerGet = () =>
      request(app!.getHttpServer()).get(publishedPath(largeProgramId)).set('Cookie', ownerCookie);
    const versions = (rows: Array<{ version: number }>) => rows.map(({ version }) => version);

    const defaultPage = await ownerGet().expect(200);
    expect(defaultPage.body.data).toHaveLength(20);
    expect(defaultPage.body.nextBeforeVersion).toBe(22);

    const first = await ownerGet().query({ limit: 40 }).expect(200);
    expect(versions(first.body.data)).toEqual(Array.from({ length: 40 }, (_, index) => 41 - index));
    expect(first.body.nextBeforeVersion).toBe(2);

    const second = await ownerGet().query({ limit: 40, beforeVersion: 2 }).expect(200);
    expect(versions(second.body.data)).toEqual([1]);
    expect(second.body.nextBeforeVersion).toBeNull();

    const exactPage = await ownerGet().query({ limit: 40, beforeVersion: 41 }).expect(200);
    expect(versions(exactPage.body.data)).toEqual(
      Array.from({ length: 40 }, (_, index) => 40 - index),
    );
    expect(exactPage.body.nextBeforeVersion).toBeNull();
  });

  it('preserves the legacy array with both published versions and the draft', async () => {
    const legacy = await request(app!.getHttpServer())
      .get(`/training-programs/${largeProgramId}/versions`)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(legacy.body).toHaveLength(42);
    expect(legacy.body[0]).toMatchObject({ version: 42, status: 'DRAFT' });
    expect(legacy.body[41]).toMatchObject({ version: 1, status: 'PUBLISHED' });
  });

  it('preserves the HTTP error envelope for an empty draft publication', async () => {
    const draft = await prisma.trainingProgramVersion.findFirstOrThrow({
      where: { programId: emptyProgramId, status: 'DRAFT' },
      select: { id: true },
    });

    const response = await request(app!.getHttpServer())
      .post(`/training-programs/${emptyProgramId}/versions/${draft.id}/publish`)
      .set('Cookie', ownerCookie)
      .expect(400);

    expect(response.body).toEqual({
      statusCode: 400,
      code: 'BAD_REQUEST',
      message: 'A program must contain at least one workout',
      error: 'Bad Request',
      requestId: expect.any(String),
      timestamp: expect.any(String),
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toBe(response.body.requestId);
    expect(
      await prisma.trainingProgramVersion.findUniqueOrThrow({
        where: { id: draft.id },
        select: { status: true, publishedAt: true },
      }),
    ).toEqual({ status: 'DRAFT', publishedAt: null });
  });

  it('preserves authorization and archived-program publication responses', async () => {
    const draft = await prisma.trainingProgramVersion.findFirstOrThrow({
      where: { programId: emptyProgramId, status: 'DRAFT' },
      select: { id: true },
    });
    const publishPath = `/training-programs/${emptyProgramId}/versions/${draft.id}/publish`;
    const http = request(app!.getHttpServer());

    await http.post(publishPath).expect(401);
    await http.post(publishPath).set('Cookie', athleteCookie).expect(403);
    await http.post(publishPath).set('Cookie', otherTrainerCookie).expect(404);

    await prisma.trainingProgram.update({
      where: { id: emptyProgramId },
      data: { status: 'ARCHIVED' },
    });
    try {
      const archived = await http.post(publishPath).set('Cookie', ownerCookie).expect(409);
      expect(archived.body).toEqual({
        statusCode: 409,
        code: 'CONFLICT',
        message: 'An archived program cannot be published',
        error: 'Conflict',
        requestId: expect.any(String),
        timestamp: expect.any(String),
      });
      expect(
        await prisma.trainingProgramVersion.findUniqueOrThrow({
          where: { id: draft.id },
          select: { status: true, publishedAt: true },
        }),
      ).toEqual({ status: 'DRAFT', publishedAt: null });
    } finally {
      await prisma.trainingProgram.update({
        where: { id: emptyProgramId },
        data: { status: 'DRAFT' },
      });
    }
  });

  it('enforces trainer access and rejects invalid pagination input', async () => {
    const http = request(app!.getHttpServer());
    const path = publishedPath(largeProgramId);
    await http.get(path).expect(401);
    await http.get(path).set('Cookie', athleteCookie).expect(403);
    await http.get(path).set('Cookie', otherTrainerCookie).expect(404);
    await http.get(publishedPath(randomUUID())).set('Cookie', ownerCookie).expect(404);

    for (const query of [
      { limit: 0 },
      { limit: 41 },
      { beforeVersion: 1.5 },
      { beforeVersion: 2_147_483_648 },
    ]) {
      await http.get(path).set('Cookie', ownerCookie).query(query).expect(400);
    }
  });
});
