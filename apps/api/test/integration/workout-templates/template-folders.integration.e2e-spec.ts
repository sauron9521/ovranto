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
])('Template folders (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication, prisma: PrismaService;
  let ownerId: string, otherId: string, ownerToken: string, otherToken: string, ownerCookie: string;
  const password = 'StrongPassword123!';
  const prefix = '/v1/template-folders';
  const origin = () => process.env.APP_URL ?? 'http://127.0.0.1:3200';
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
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      await app?.close();
    }
  }, 20000);
  it('authenticates both surfaces and isolates private folders', async () => {
    await http().get(prefix).expect('Cache-Control', 'no-store').expect(401);
    await http()
      .post(prefix)
      .set('Authorization', auth())
      .send({ name: 'Injected', ownerId: otherId })
      .expect(400);
    const res = await http()
      .post(prefix)
      .set('Authorization', auth())
      .send({ name: '  Strength  ' })
      .expect('Cache-Control', 'no-store')
      .expect(201);
    const id = String(res.body.id);
    expect(res.body).toMatchObject({ name: 'Strength', sortOrder: 0, archivedAt: null });
    expect(res.body).not.toHaveProperty('ownerId');
    const own = await http().get('/template-folders').set('Cookie', ownerCookie).expect(200);
    expect(own.body.data).toEqual([res.body]);
    const foreign = await http().get(prefix).set('Authorization', auth(otherToken)).expect(200);
    expect(foreign.body.data).toEqual([]);
    const compare = compareAuthorizationResponses(app);
    const before = await prisma.templateFolder.findUniqueOrThrow({ where: { id } });
    for (const base of ['/template-folders', prefix]) {
      await compare(
        () =>
          http()
            .get(base + '/' + id)
            .set('Authorization', auth(otherToken)),
        404,
        'handler',
      );
      await compare(
        () =>
          http()
            .patch(base + '/' + id)
            .set('Authorization', auth(otherToken))
            .send({ name: 'Foreign edit' }),
        404,
        'handler',
      );
      await compare(
        () =>
          http()
            .delete(base + '/' + id)
            .set('Authorization', auth(otherToken)),
        404,
        'handler',
      );
    }
    expect(await prisma.templateFolder.findUniqueOrThrow({ where: { id } })).toEqual(before);
    await http()
      .patch(prefix + '/' + id)
      .set('Cookie', ownerCookie)
      .set('Origin', origin())
      .send({ name: 'Strength updated' })
      .expect(200);
    const saved = await http()
      .get(prefix + '/' + id)
      .set('Authorization', auth())
      .expect(200);
    expect(saved.body.name).toBe('Strength updated');
  });
  it('serializes concurrent creation and rejects stale and foreign reorder requests', async () => {
    const created = await Promise.all(
      ['Cardio', 'Mobility'].map((name) =>
        http().post(prefix).set('Authorization', auth()).send({ name }),
      ),
    );
    for (const res of created) expect(res.status).toBe(201);
    expect(new Set(created.map((res) => res.body.sortOrder)).size).toBe(2);
    const all = await http()
      .get(prefix + '?limit=100')
      .set('Authorization', auth())
      .expect(200);
    const ids = (all.body.data as { id: string }[]).map((row) => row.id);
    expect(ids).toHaveLength(3);
    const paged = await http()
      .get(prefix + '?page=2&limit=2')
      .set('Authorization', auth())
      .expect(200);
    expect(paged.body.meta).toEqual({ total: 3, skip: 2, take: 2, totalPages: 2 });
    expect(paged.body.data).toEqual([all.body.data[2]]);
    await http()
      .get(prefix + '?limit=101')
      .set('Authorization', auth())
      .expect(400);
    const foreign = await http()
      .post(prefix)
      .set('Authorization', auth(otherToken))
      .send({ name: 'Other folder' })
      .expect(201);
    await http()
      .patch(prefix + '/reorder')
      .set('Authorization', auth())
      .send({ expectedIds: ids, folderIds: [ids[0], ids[1], foreign.body.id] })
      .expect(400);
    const desired = [...ids].reverse();
    const reordered = await http()
      .patch(prefix + '/reorder')
      .set('Authorization', auth())
      .send({ expectedIds: ids, folderIds: desired })
      .expect(200);
    expect(
      (reordered.body.data as { id: string; sortOrder: number }[]).map((row) => [
        row.id,
        row.sortOrder,
      ]),
    ).toEqual(desired.map((id, i) => [id, i]));
    await http()
      .patch(prefix + '/reorder')
      .set('Authorization', auth())
      .send({ expectedIds: ids, folderIds: ids })
      .expect(409);
    const latest = await http().get(prefix).set('Authorization', auth()).expect(200);
    expect(latest.body.data).toEqual(reordered.body.data);
  });
  it('archives only empty owned folders, keeps archive readable and blocks edits', async () => {
    const folder = await prisma.templateFolder.findFirstOrThrow({
      where: { ownerId, archivedAt: null },
    });
    const template = await prisma.workoutTemplate.create({
      data: { ownerId, folderId: folder.id, title: 'Existing template', sortOrder: 0 },
    });
    await http()
      .delete(prefix + '/' + folder.id)
      .set('Authorization', auth())
      .expect(409);
    await prisma.workoutTemplate.update({
      where: { id: template.id },
      data: { archivedAt: new Date() },
    });
    const res = await http()
      .delete(prefix + '/' + folder.id)
      .set('Authorization', auth())
      .expect(200);
    expect(res.body.archivedAt).toEqual(expect.any(String));
    await http()
      .patch(prefix + '/' + folder.id)
      .set('Authorization', auth())
      .send({ name: 'Forbidden edit' })
      .expect(409);
    await http()
      .delete(prefix + '/' + folder.id)
      .set('Authorization', auth())
      .expect(409);
    await http()
      .get(prefix + '/' + folder.id)
      .set('Authorization', auth())
      .expect(200);
    const archived = await http()
      .get(prefix + '?status=archived')
      .set('Authorization', auth())
      .expect(200);
    expect(archived.body.data).toEqual([res.body]);
    expect(
      (await prisma.workoutTemplate.findUniqueOrThrow({ where: { id: template.id } })).folderId,
    ).toBe(folder.id);
  });
  it.each(['list', 'detail'] as const)(
    'denies %s when account role changes at read admission',
    async (operation) => {
      const created = await http()
        .post(prefix)
        .set('Authorization', auth())
        .send({ name: 'Private snapshot fixture' })
        .expect(201);
      const id = String(created.body.id);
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
