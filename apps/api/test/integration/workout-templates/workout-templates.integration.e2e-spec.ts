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
import {
  ACCOUNT_CAPABILITIES_READER,
  type AccountCapabilitiesReader,
} from '#core/accounts/public-api';
import { compareAuthorizationResponses } from '../auth/authorization-http-parity.js';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Workout templates (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication, prisma: PrismaService;
  let ownerId: string, otherId: string, ownerToken: string, otherToken: string, ownerCookie: string;
  let exerciseId: string, privateId: string, foreignExerciseId: string, archivedExerciseId: string;
  const password = 'StrongPassword123!';
  const prefix = '/v1/workout-templates';
  const http = () => request(app.getHttpServer());
  const auth = (token = ownerToken) => 'Bearer ' + token;
  beforeAll(async () => {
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
  afterAll(async () => {
    try {
      if (prisma) {
        const ids = [ownerId, otherId].filter(Boolean);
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
    title: 'Strength session',
    notes: 'Template note',
    exercises: [
      {
        exerciseId,
        notes: 'Exercise note',
        sets: [
          { plannedReps: 8, plannedWeightKg: 62.5, targetRir: 0, restSeconds: 0 },
          { setType: 'DROP_SET', plannedReps: 12 },
        ],
      },
      { exerciseId: privateId, sets: [{ plannedDurationSeconds: 60 }] },
    ],
  });
  it('creates ordered prescriptions with server snapshots and denies unavailable exercise references', async () => {
    await http().get(prefix).expect(401);
    for (const unavailable of [foreignExerciseId, archivedExerciseId, randomUUID()])
      await http()
        .post(prefix)
        .set('Authorization', auth())
        .send({ ...content(), exercises: [{ exerciseId: unavailable, sets: [] }] })
        .expect(400);
    await http()
      .post(prefix)
      .set('Authorization', auth())
      .send({
        ...content(),
        exercises: Array.from({ length: 5 }, () => ({
          exerciseId,
          sets: Array.from({ length: 41 }, () => ({})),
        })),
      })
      .expect(400);
    const res = await http()
      .post(prefix)
      .set('Authorization', auth())
      .send(content())
      .expect('Cache-Control', 'no-store')
      .expect(201);
    const { template, revision } = res.body;
    expect(revision).toMatch(/^[a-f0-9]{64}$/);
    expect(template).not.toHaveProperty('ownerId');
    expect(template.exercises).toMatchObject([
      {
        exerciseId,
        exerciseTypeSnapshot: 'STRENGTH',
        sortOrder: 0,
        sets: [
          { setNumber: 1, plannedWeightKg: '62.5', plannedReps: 8, targetRir: 0, restSeconds: 0 },
          { setNumber: 2, setType: 'DROP_SET' },
        ],
      },
      { exerciseId: privateId, exerciseTypeSnapshot: 'CARDIO', sortOrder: 1 },
    ]);
    const own = await http()
      .get('/workout-templates/' + template.id)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(own.body).toEqual(res.body);
    const listing = await http().get(prefix).set('Authorization', auth()).expect(200);
    expect(listing.body.data).toHaveLength(1);
    expect(listing.body.data[0]).not.toHaveProperty('exercises');
    const compare = compareAuthorizationResponses(app);
    for (const base of ['/workout-templates', prefix]) {
      const path = base + '/' + template.id;
      await compare(() => http().get(path).set('Authorization', auth(otherToken)), 404, 'handler');
      await compare(
        () =>
          http()
            .patch(path)
            .set('Authorization', auth(otherToken))
            .send({ ...content(), expectedRevision: revision }),
        404,
        'handler',
      );
      await compare(
        () =>
          http()
            .post(path + '/clone')
            .set('Authorization', auth(otherToken))
            .send({ folderId: null, title: 'Forbidden copy', expectedRevision: revision }),
        404,
        'handler',
      );
      await compare(
        () =>
          http()
            .delete(path + '?expectedRevision=' + revision)
            .set('Authorization', auth(otherToken)),
        404,
        'handler',
      );
    }
    expect(
      (
        await http()
          .get(prefix + '/' + template.id)
          .set('Authorization', auth())
          .expect(200)
      ).body,
    ).toEqual(res.body);
    expect(await prisma.workoutTemplate.count({ where: { ownerId: otherId } })).toBe(0);
  });
  it('atomically replaces content with a revision guard, rejects stale concurrent writes and clones independent rows', async () => {
    const created = await http()
      .post(prefix)
      .set('Authorization', auth())
      .send(content())
      .expect(201);
    const id = created.body.template.id,
      revision = created.body.revision;
    await http()
      .patch(prefix + '/' + id)
      .set('Authorization', auth())
      .send({
        ...content(),
        expectedRevision: revision,
        exercises: [{ exerciseId: foreignExerciseId, sets: [] }],
      })
      .expect(400);
    expect(
      (
        await http()
          .get(prefix + '/' + id)
          .set('Authorization', auth())
          .expect(200)
      ).body,
    ).toEqual(created.body);
    const writes = await Promise.all(
      ['Winner A', 'Winner B'].map((title) =>
        http()
          .patch(prefix + '/' + id)
          .set('Authorization', auth())
          .send({ ...content(), title, expectedRevision: revision }),
      ),
    );
    expect(writes.map((res) => res.status).sort((a, b) => a - b)).toEqual([200, 409]);
    const winner = writes.find((res) => res.status === 200)!.body;
    expect(winner.revision).not.toBe(revision);
    const copy = await http()
      .post(prefix + '/' + id + '/clone')
      .set('Authorization', auth())
      .send({ folderId: null, title: 'Independent copy', expectedRevision: winner.revision })
      .expect(201);
    expect(copy.body.template.id).not.toBe(id);
    expect(copy.body.template.exercises[0].id).not.toBe(winner.template.exercises[0].id);
    expect(copy.body.template.exercises[0].sets[0].id).not.toBe(
      winner.template.exercises[0].sets[0].id,
    );
    expect(copy.body.template.exercises[0].sets[0]).toMatchObject({
      plannedWeightKg: '62.5',
      targetRir: 0,
      restSeconds: 0,
    });
    expect(
      (
        await http()
          .get(prefix + '/' + id)
          .set('Authorization', auth())
          .expect(200)
      ).body,
    ).toEqual(winner);
  });
  it('moves, reorders and archives only owned active resources', async () => {
    const folder = await prisma.templateFolder.create({
      data: { ownerId, name: 'Templates', sortOrder: 0 },
    });
    const foreign = await prisma.templateFolder.create({
      data: { ownerId: otherId, name: 'Other', sortOrder: 0 },
    });
    const created = await http()
      .post(prefix)
      .set('Authorization', auth())
      .send(content())
      .expect(201);
    const id = created.body.template.id,
      rev = created.body.revision;
    await http()
      .post(prefix)
      .set('Authorization', auth())
      .send({ ...content(), folderId: foreign.id })
      .expect(404);
    await http()
      .patch(prefix + '/' + id + '/move')
      .set('Authorization', auth())
      .send({ folderId: foreign.id, expectedRevision: rev })
      .expect(404);
    const moved = await http()
      .patch(prefix + '/' + id + '/move')
      .set('Authorization', auth())
      .send({ folderId: folder.id, expectedRevision: rev })
      .expect(200);
    expect(moved.body.template.folderId).toBe(folder.id);
    await http()
      .delete('/v1/template-folders/' + folder.id)
      .set('Authorization', auth())
      .expect(409);
    const second = await http()
      .post(prefix)
      .set('Authorization', auth())
      .send({ ...content(), folderId: folder.id })
      .expect(201);
    const ids = [id, second.body.template.id];
    await http()
      .patch(prefix + '/reorder')
      .set('Authorization', auth())
      .send({ folderId: folder.id, expectedIds: ids, templateIds: [ids[1], ids[0]] })
      .expect(200);
    await http()
      .patch(prefix + '/reorder')
      .set('Authorization', auth())
      .send({ folderId: folder.id, expectedIds: ids, templateIds: ids })
      .expect(409);
    const list = await http()
      .get(prefix + '?folderId=' + folder.id)
      .set('Authorization', auth())
      .expect(200);
    expect(list.body.data.map((row: { id: string }) => row.id)).toEqual([...ids].reverse());
    const current = await http()
      .get(prefix + '/' + id)
      .set('Authorization', auth())
      .expect(200);
    const archived = await http()
      .delete(prefix + '/' + id + '?expectedRevision=' + current.body.revision)
      .set('Authorization', auth())
      .expect(200);
    expect(archived.body.template.archivedAt).toEqual(expect.any(String));
    await http()
      .patch(prefix + '/' + id)
      .set('Authorization', auth())
      .send({ ...content(), expectedRevision: archived.body.revision })
      .expect(409);
    const archive = await http()
      .get(prefix + '?folderId=' + folder.id + '&status=archived')
      .set('Authorization', auth())
      .expect(200);
    expect(archive.body.data.map((row: { id: string }) => row.id)).toEqual([id]);
    const last = await http()
      .get(prefix + '/' + ids[1])
      .set('Authorization', auth())
      .expect(200);
    await http()
      .delete(prefix + '/' + ids[1] + '?expectedRevision=' + last.body.revision)
      .set('Authorization', auth())
      .expect(200);
    await http()
      .delete('/v1/template-folders/' + folder.id)
      .set('Authorization', auth())
      .expect(200);
    await http()
      .post(prefix)
      .set('Authorization', auth())
      .send({ ...content(), folderId: folder.id })
      .expect(409);
  });
  it.each(['list', 'detail'] as const)(
    'denies %s when account role changes at read admission',
    async (operation) => {
      const created = await http()
        .post(prefix)
        .set('Authorization', auth())
        .send(content())
        .expect(201);
      const id = String(created.body.template.id);
      const reader = app.get<AccountCapabilitiesReader>(ACCOUNT_CAPABILITIES_READER);
      const read = reader.getAccountCapabilities.bind(reader);
      const changeRole = () =>
        prisma.user.update({ where: { id: ownerId }, data: { role: 'ADMIN' } });
      // Deterministic interleaving: commit the role change at the boundary between
      // the former root-client preflight and the resource snapshot. Never mock
      // the authorization decision or the database query itself.
      const admission = vi
        .spyOn(reader, 'getAccountCapabilities')
        .mockImplementationOnce(async (accountId, tx) => {
          if (tx) {
            await changeRole();
            return read(accountId, tx);
          }
          const stale = await read(accountId);
          await changeRole();
          return stale;
        });
      try {
        const response = await http()
          .get(operation === 'list' ? prefix : prefix + '/' + id)
          .set('Authorization', auth())
          .expect('Cache-Control', 'no-store')
          .expect(403);
        expect(response.body).not.toHaveProperty('data');
        expect(response.body).not.toHaveProperty('template');
        expect(response.body).not.toHaveProperty('id');
        expect(admission).toHaveBeenCalledExactlyOnceWith(ownerId, expect.any(Object));
      } finally {
        admission.mockRestore();
        await prisma.user.update({ where: { id: ownerId }, data: { role: 'ATHLETE' } });
      }
    },
  );
});
