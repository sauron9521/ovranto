import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';

import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';

import { AppModule } from '../../../src/app.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { compareAuthorizationResponses } from '../../integration/auth/authorization-http-parity.js';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Published training program versions (HTTP + PostgreSQL): $mode', ({ candidate }) => {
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
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error(
        'Relationship authorization rehearsal requires disposable loopback PostgreSQL',
      );
    const moduleRef = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), AppModule],
    })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());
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
        await prisma.workout.deleteMany({
          where: { programAssignment: { version: { programId: { in: programIds } } } },
        });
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

  it('preserves program and version authorization for all 13 handlers and both URI forms', async () => {
    const http = request(app!.getHttpServer());
    const tokens = app!.get(TokenService);
    const [ownerId, otherId, athleteId] = userIds;
    const bearer = async (id: string) => 'Bearer ' + (await tokens.issue(id)).accessToken;
    const ownerBearer = await bearer(ownerId!);
    const otherBearer = await bearer(otherId!);
    const athleteBearer = await bearer(athleteId!);
    const programPath = '/training-programs/' + oneVersionProgramId;
    const draft = await prisma.trainingProgramVersion.findFirstOrThrow({
      where: { programId: oneVersionProgramId, status: 'DRAFT' },
    });
    const versionPath = programPath + '/versions/' + draft.id;
    const before = await prisma.trainingProgram.findUniqueOrThrow({
      where: { id: oneVersionProgramId },
      include: { versions: { orderBy: { id: 'asc' } } },
    });
    const revision = 'a'.repeat(64);
    const routes = [
      ['post', '/training-programs', { title: 'Denied creation' }, false],
      ['get', '/training-programs', undefined, false],
      ['get', programPath, undefined, true],
      ['delete', programPath, undefined, true],
      ['get', programPath + '/versions', undefined, true],
      ['get', programPath + '/published-versions', undefined, true],
      ['post', programPath + '/versions/drafts', undefined, true],
      ['get', versionPath, undefined, true],
      ['patch', versionPath, { title: 'Denied change' }, true],
      ['get', versionPath + '/draft-content', undefined, true],
      [
        'patch',
        versionPath + '/draft-content',
        {
          expectedRevision: revision,
          changes: [{ kind: 'metadata', values: { title: 'Denied change' } }],
        },
        true,
      ],
      ['post', versionPath + '/publish', undefined, true],
      ['post', versionPath + '/publish-reviewed', { expectedRevision: revision }, true],
    ] as const;
    for (const prefix of ['', '/v1']) {
      for (const [method, path, body, foreignScoped] of routes) {
        const call = () => {
          const req = http[method](prefix + path);
          return body ? req.send(body) : req;
        };
        await call().expect(401);
        for (const [header, credential] of [
          ['Cookie', athleteCookie],
          ['Authorization', athleteBearer],
        ] as const) {
          const denied = await call().set(header, credential).expect(403);
          expect(denied.body).toMatchObject({
            statusCode: 403,
            code: 'FORBIDDEN',
            message: 'Only active trainers can manage training programs',
          });
          expect(denied.headers['cache-control']).toContain('no-store');
          expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
        }
        if (foreignScoped) {
          await call().set('Cookie', otherTrainerCookie).expect(404);
          await call().set('Authorization', otherBearer).expect(404);
        }
        if (method === 'get') {
          const cookie = await call().set('Cookie', ownerCookie).expect(200);
          const token = await call().set('Authorization', ownerBearer).expect(200);
          expect(token.body).toEqual(cookie.body);
        }
      }
      await http
        .get(prefix + '/training-programs/not-a-uuid')
        .set('Authorization', athleteBearer)
        .expect(400);
      await http
        .patch(prefix + versionPath + '/draft-content')
        .set('Cookie', athleteCookie)
        .send({ expectedRevision: revision, changes: [] })
        .expect(400);
      await http
        .post(prefix + versionPath + '/publish-reviewed')
        .set('Authorization', athleteBearer)
        .send({ expectedRevision: 'invalid' })
        .expect(400);
      expect(
        (
          await http
            .get(prefix + '/training-programs')
            .set('Authorization', otherBearer)
            .expect(200)
        ).body.data,
      ).toEqual([]);
    }
    expect(
      await prisma.trainingProgram.findUniqueOrThrow({
        where: { id: oneVersionProgramId },
        include: { versions: { orderBy: { id: 'asc' } } },
      }),
    ).toEqual(before);
    expect(await prisma.trainingProgram.count({ where: { trainerId: athleteId! } })).toBe(0);
  }, 30_000);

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

      // All nested mutation handlers already have successful lifecycle assertions above.
      // Exercise the same concrete resources with unauthorized callers and stale capability.
      const nestedRoutes = [
        ['post', workouts, { title: 'Denied workout', weekNumber: 3, dayNumber: 1 }],
        ['patch', workout, { title: 'Denied edit' }],
        ['delete', workout, undefined],
        ['post', exercises, { exerciseId: library[1]!.id }],
        ['patch', exercises + '/reorder', { exerciseIds: [firstExercise.id] }],
        ['patch', exercise, { notes: 'Denied edit' }],
        ['delete', exercise, undefined],
        ['post', sets, { plannedReps: 12 }],
        ['patch', sets + '/reorder', { setIds: [firstSet.id] }],
        ['patch', sets + '/' + String(firstSet.id), { plannedReps: 12 }],
        ['delete', sets + '/' + String(firstSet.id), undefined],
      ] as const;
      const tokens = app!.get(TokenService);
      const ownerId = userIds[0]!;
      const foreignBearer = 'Bearer ' + (await tokens.issue(userIds[1]!)).accessToken;
      const athleteBearer = 'Bearer ' + (await tokens.issue(userIds[2]!)).accessToken;
      const ownerToken = 'Bearer ' + (await tokens.issue(ownerId)).accessToken;
      const readNested = () =>
        prisma.trainingProgramVersion.findUniqueOrThrow({
          where: { id: String(program.versions[0].id) },
          include: {
            workouts: {
              orderBy: { id: 'asc' },
              include: {
                exercises: {
                  orderBy: { id: 'asc' },
                  include: { sets: { orderBy: { id: 'asc' } } },
                },
              },
            },
          },
        });
      const nestedBefore = await readNested();
      for (const uriPrefix of ['', '/v1']) {
        for (const [method, route, body] of nestedRoutes) {
          const call = () => {
            const req = http[method](uriPrefix + route);
            return body ? req.send(body) : req;
          };
          await call().expect(401);
          await call().set('Cookie', athleteCookie).expect(403);
          await call().set('Authorization', athleteBearer).expect(403);
          await call().set('Cookie', otherTrainerCookie).expect(404);
          await call().set('Authorization', foreignBearer).expect(404);
          await call()
            .set('Cookie', ownerCookie)
            .set('Origin', 'https://untrusted.example.test')
            .expect(401);
        }
      }
      expect(await readNested()).toEqual(nestedBefore);
      // Legacy TRAINER fallback is denied when a persisted inactive profile exists.
      // Reuse the issued cookie/token rather than authenticating after revocation.
      await prisma.trainerProfile.create({ data: { userId: ownerId, isActive: false } });
      try {
        for (const uriPrefix of ['', '/v1']) {
          for (const [method, route, body] of nestedRoutes) {
            const req = http[method](uriPrefix + route).set('Authorization', ownerToken);
            await (body ? req.send(body) : req).expect(403);
          }
          await http
            .patch(uriPrefix + workout)
            .set('Cookie', ownerCookie)
            .send({ title: 'Revoked edit' })
            .expect(403);
        }
        expect(await readNested()).toEqual(nestedBefore);
      } finally {
        await prisma.trainerProfile.delete({ where: { userId: ownerId } });
      }

      const duplicatePath = workout + '/duplicate';
      const destination = { weekNumber: 2, dayNumber: 1 };
      const compareDuplicate = compareAuthorizationResponses(app!);
      const readDraft = () =>
        prisma.trainingProgramWorkout.findMany({
          where: { versionId: String(program.versions[0].id) },
          orderBy: { id: 'asc' },
        });
      const draftBefore = await readDraft();
      for (const uriPrefix of ['', '/v1']) {
        await compareDuplicate(
          () => http.post(uriPrefix + duplicatePath).send(destination),
          401,
          'guard',
        );
        await compareDuplicate(
          () =>
            http
              .post(uriPrefix + duplicatePath)
              .set('Cookie', otherTrainerCookie)
              .send(destination),
          404,
          'handler',
        );
        await compareDuplicate(
          () =>
            http
              .post(uriPrefix + duplicatePath)
              .set('Cookie', athleteCookie)
              .send(destination),
          403,
          'handler',
        );
        await compareDuplicate(
          () =>
            http
              .post(uriPrefix + duplicatePath)
              .set('Cookie', ownerCookie)
              .send({ weekNumber: 0, dayNumber: 1 }),
          400,
          'handler',
        );
      }
      expect(await readDraft()).toEqual(draftBefore);
      const duplicate = await post(duplicatePath, destination).expect(201);
      expect(duplicate.body.workouts).toHaveLength(2);
      const copied = duplicate.body.workouts.find(
        (item: { weekNumber: number; dayNumber: number }) =>
          item.weekNumber === 2 && item.dayNumber === 1,
      );
      expect(copied).toMatchObject({
        ...destination,
        title: 'Upper body and core',
        exercises: [{ notes: 'Keep the movement controlled', sets: [{ plannedReps: 10 }] }],
      });
      expect(copied.id).not.toBe(firstWorkout.id);
      expect(copied.exercises[0].id).not.toBe(firstExercise.id);
      expect(copied.exercises[0].sets[0].id).not.toBe(firstSet.id);
      await compareDuplicate(
        () =>
          http
            .post(otherPrefix + duplicatePath)
            .set('Cookie', ownerCookie)
            .send(destination),
        409,
        'handler',
      );
      expect(await readDraft()).toHaveLength(2);
      await remove(workouts + '/' + String(copied.id)).expect(200);

      const ownerBearer = 'Bearer ' + (await app!.get(TokenService).issue(userIds[0]!)).accessToken;
      const snapshot = await http
        .get(prefix + versionPath + '/draft-content')
        .set('Authorization', ownerBearer)
        .expect(200);
      const saved = await http
        .patch(prefix + versionPath + '/draft-content')
        .set('Authorization', ownerBearer)
        .send({
          expectedRevision: snapshot.body.revision,
          changes: [{ kind: 'metadata', values: { title: 'Reviewed strength plan' } }],
        })
        .expect(200);
      expect(saved.body.version.title).toBe('Reviewed strength plan');
      expect(saved.body.revision).not.toBe(snapshot.body.revision);
      await http
        .patch(prefix + versionPath + '/draft-content')
        .set('Cookie', ownerCookie)
        .send({
          expectedRevision: snapshot.body.revision,
          changes: [{ kind: 'metadata', values: { title: 'Stale edit' } }],
        })
        .expect(409);
      const published =
        prefix === '/v1'
          ? await http
              .post(prefix + versionPath + '/publish-reviewed')
              .set('Authorization', ownerBearer)
              .send({ expectedRevision: saved.body.revision })
              .expect(200)
          : await post(versionPath + '/publish').expect(200);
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
      const compare = compareAuthorizationResponses(app!);
      const assignmentBeforeDenials = await prisma.trainingProgramAssignment.findUniqueOrThrow({
        where: { id: String(active.body.id) },
      });
      const assignmentList = base + '/assignments';
      for (const uriPrefix of ['', '/v1']) {
        await http.get(uriPrefix + assignmentList).expect(401);
        await http.get(uriPrefix + assignment).expect(401);
        for (const [header, credential] of [
          ['Cookie', ownerCookie],
          ['Cookie', athleteCookie],
          ['Authorization', ownerToken],
          ['Authorization', athleteBearer],
        ] as const) {
          const list = await http
            .get(uriPrefix + assignmentList)
            .set(header, credential)
            .expect(200);
          expect(list.body.data).toEqual(
            expect.arrayContaining([expect.objectContaining({ id: active.body.id })]),
          );
          const detail = await http
            .get(uriPrefix + assignment)
            .set(header, credential)
            .expect(200);
          expect(detail.body).toMatchObject({ id: active.body.id, status: 'ACTIVE' });
        }
        for (const [header, credential] of [
          ['Cookie', otherTrainerCookie],
          ['Authorization', foreignBearer],
        ] as const) {
          const list = await http
            .get(uriPrefix + assignmentList)
            .set(header, credential)
            .expect(200);
          expect(list.body.data).toEqual([]);
          await http
            .get(uriPrefix + assignment)
            .set(header, credential)
            .expect(404);
          await http
            .post(uriPrefix + assignment + '/cancel')
            .set(header, credential)
            .expect(404);
          await http
            .post(uriPrefix + assignments)
            .set(header, credential)
            .send({ trainerAthleteId: relationshipId })
            .expect(404);
        }
        await http.post(uriPrefix + assignment + '/cancel').expect(401);
        await http
          .post(uriPrefix + assignment + '/cancel')
          .set('Cookie', athleteCookie)
          .expect(403);
      }
      const before = await prisma.trainingProgramAssignment.findUniqueOrThrow({
        where: { id: String(active.body.id) },
      });
      expect(before).toEqual(assignmentBeforeDenials);
      for (const uriPrefix of ['', '/v1']) {
        await compare(() => http.post(uriPrefix + assignment + '/complete'), 401, 'guard');
        await compare(
          () => http.post(uriPrefix + assignment + '/complete').set('Cookie', ownerCookie),
          403,
          'handler',
        );
        await compare(
          () => http.post(uriPrefix + assignment + '/complete').set('Cookie', otherTrainerCookie),
          404,
          'handler',
        );
        await compare(
          () => http.get(uriPrefix + assignment).set('Cookie', otherTrainerCookie),
          404,
          'handler',
        );
      }
      expect(
        await prisma.trainingProgramAssignment.findUniqueOrThrow({
          where: { id: String(active.body.id) },
        }),
      ).toEqual(before);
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
      const fromProgram = {
        assignmentId: String(secondAssignment.body.id),
        programWorkoutId: String(firstWorkout.id),
      };
      const countCreated = () =>
        prisma.workout.count({ where: { programAssignmentId: fromProgram.assignmentId } });
      for (const uriPrefix of ['', '/v1']) {
        const route = uriPrefix + '/workouts/from-program';
        await compare(() => http.post(route).send(fromProgram), 401, 'guard');
        await compare(
          () => http.post(route).set('Cookie', otherTrainerCookie).send(fromProgram),
          404,
          'handler',
        );
        await compare(
          () =>
            http
              .post(route)
              .set('Cookie', athleteCookie)
              .send({ ...fromProgram, assignmentId: 'invalid' }),
          400,
          'handler',
        );
      }
      expect(await countCreated()).toBe(0);
      const key = randomUUID();
      const created = await http
        .post(prefix + '/workouts/from-program')
        .set('Cookie', athleteCookie)
        .set('Idempotency-Key', key)
        .send(fromProgram)
        .expect(201);
      expect(created.body).toMatchObject({
        athleteId: userIds[2],
        programAssignmentId: fromProgram.assignmentId,
        programWorkoutId: fromProgram.programWorkoutId,
        status: 'PLANNED',
        exercises: [{ sets: [{ plannedReps: 10 }] }],
      });
      await http
        .post(otherPrefix + '/workouts/from-program')
        .set('Cookie', athleteCookie)
        .set('Idempotency-Key', key)
        .send(fromProgram)
        .expect(201, created.body);
      expect(await countCreated()).toBe(1);
      await prisma.workout.delete({ where: { id: String(created.body.id) } });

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
