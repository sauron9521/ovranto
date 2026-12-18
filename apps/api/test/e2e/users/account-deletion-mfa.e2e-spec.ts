import { enableUriVersioning } from '#common/http/uri-versioning';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { MfaService, PasswordHasher } from '@nestjs/authentication';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { AccountDeletionRequestsService } from '../../../src/core/account-deletion-requests/public-api.js';
import { AccountDeletionRequestsRepository } from '../../../src/core/account-deletion-requests/repositories/account-deletion-requests.repository.js';
import { AdminMfaEnrollmentService } from '../../../src/core/authentication/services/admin-mfa-enrollment.service.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { codeAt } from '../../utility/totp-code.js';

function cookie(header: string | string[] | undefined, name: string): string {
  const values = Array.isArray(header) ? header : header ? [header] : [];
  const value = values.find((entry) => entry.startsWith(name + '='))?.split(';')[0];
  if (!value) throw new Error('Expected session cookie');
  return value;
}

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])(
  'Account deletion confirmation during staged MFA rollout (HTTP + PostgreSQL): $mode',
  ({ candidate }) => {
    let app: INestApplication;
    let prisma: PrismaService;
    const userId = randomUUID();
    const email = `deletion-mfa-${userId}@example.test`;
    const password = 'Test-only confirmation password!';
    const path = '/users/me/account-deletion-request';

    beforeAll(async () => {
      useTestDatabase();
      if (
        !['127.0.0.1', 'localhost', '[::1]'].includes(
          new URL(process.env.TEST_DATABASE_URL!).hostname,
        )
      )
        throw new Error('Account authorization rehearsal requires disposable loopback PostgreSQL');
      // Keep the registered MFA provider and all authentication stores unchanged.
      // Disable only the outer IP quota to isolate the real account-level budget.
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
      await prisma.user.create({
        data: {
          id: userId,
          email,
          passwordHash: await app.get(PasswordHasher).hash(password),
          emailVerified: true,
          role: 'ADMIN',
        },
      });
    }, 30_000);

    afterAll(async () => {
      try {
        await prisma?.outboxEvent.deleteMany({ where: { actorUserId: userId } });
        await prisma?.mfaLifecycleAudit.deleteMany({ where: { userId } });
        await prisma?.user.deleteMany({ where: { id: userId } });
      } finally {
        await app?.close();
      }
    }, 20_000);

    it('rejects confirmed accounts independently of the global verifier and Admin keyring', async () => {
      const http = request(app.getHttpServer());
      const input = { confirm: true as const, password };
      const login = await http.post('/auth/login').send({ email, password }).expect(200);
      const ordinary = cookie(login.headers['set-cookie'], '__Host-sid');
      const token = await http.post('/auth/token').send({ email, password }).expect(200);
      const bearer = 'Bearer ' + String(token.body.accessToken);
      const admin = await http.post('/auth/admin-login').send({ email, password }).expect(200);
      const adminCookie = cookie(admin.headers['set-cookie'], '__Host-admin-sid');
      const sessionId = createHash('sha256')
        .update(adminCookie.split('=', 2)[1]!)
        .digest('base64url');
      const config = app.get(ConfigService);
      const keyring = randomBytes(32).toString('base64url');
      config.set('MFA_ENCRYPTION_KEYS', keyring);
      const enrollment = app.get(AdminMfaEnrollmentService);
      const principal = { userId, sessionId };
      const staged = await enrollment.begin(principal, password);
      await http.get(path).set('Cookie', ordinary).expect(200);
      await http.post(path).set('Cookie', adminCookie).send(input).expect(401);
      await http
        .post('/v1' + path)
        .set('Cookie', adminCookie)
        .send(input)
        .expect(401);

      expect(await enrollment.confirm(principal, codeAt(staged.secret))).not.toBeNull();
      expect(await prisma.mfaAuthenticator.findUniqueOrThrow({ where: { userId } })).toMatchObject({
        confirmed: true,
        secret: expect.stringMatching(/^v1\./),
      });
      expect(await app.get(MfaService).isEnrolled(userId)).toBe(false);

      // Even if a caller has a current credential snapshot, the persistence
      // boundary must independently reject an enrolled owner under the lock.
      const repository = app.get(AccountDeletionRequestsRepository);
      const current = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { passwordHash: true, authInvalidatedAt: true },
      });
      await expect(repository.submit(userId, current)).resolves.toBeNull();

      const service = app.get(AccountDeletionRequestsService);
      await expect(service.submit(userId, input)).rejects.toMatchObject({ status: 403 });
      await expect(
        service.submit(userId, { ...input, totpCode: codeAt(staged.secret) }),
      ).rejects.toMatchObject({ status: 403 });
      config.set('MFA_ENCRYPTION_KEYS', undefined);
      await expect(
        service.submit(userId, { ...input, totpCode: codeAt(staged.secret) }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(service.submit(userId, input)).rejects.toMatchObject({ status: 429 });

      for (const uri of [path, '/v1' + path]) {
        await http.get(uri).set('Cookie', ordinary).expect(401);
        await http.post(uri).set('Cookie', ordinary).send(input).expect(401);
        await http.get(uri).set('Authorization', bearer).expect(401);
        await http.post(uri).set('Authorization', bearer).send(input).expect(401);
      }
      await http.post('/auth/login').send({ email, password }).expect(401);
      expect(await prisma.accountDeletionRequest.count({ where: { userId } })).toBe(0);
      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: userId },
          select: { status: true, deletedAt: true },
        }),
      ).toEqual({ status: 'ACTIVE', deletedAt: null });
    }, 20_000);

    it('rejects intake after concurrent factor activation', async () => {
      const id = randomUUID();
      const repository = app.get(AccountDeletionRequestsRepository);
      await prisma.user.create({
        data: {
          id,
          email: `deletion-lock-${id}@example.test`,
          passwordHash: await app.get(PasswordHasher).hash(password),
          emailVerified: true,
          role: 'ATHLETE',
        },
      });
      let release!: () => void;
      let locked!: (pid: number) => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const acquired = new Promise<number>((resolve) => {
        locked = resolve;
      });
      let activation: Promise<void> | undefined;
      let submission: Promise<unknown> | undefined;
      try {
        const snapshot = await repository.findConfirmationCredentials(id);
        if (!snapshot) throw new Error('Expected eligible fixture');
        activation = prisma.$transaction(
          async (tx) => {
            const [backend] = await tx.$queryRaw<Array<{ pid: number }>>`
              SELECT pg_backend_pid() AS pid
            `;
            await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${id} FOR UPDATE`;
            // Model the persisted activation under the same owner lock used by
            // enrollment. The synthetic secret is never used for verification.
            await tx.mfaAuthenticator.create({
              data: { userId: id, secret: 'synthetic-lock-fixture', confirmed: true },
            });
            locked(backend.pid);
            await hold;
          },
          { timeout: 15_000 },
        );
        const pid = await Promise.race([
          acquired,
          activation.then(() => {
            throw new Error('Activation ended before the owner lock was observed');
          }),
        ]);
        // Attach a rejection handler immediately while observing the DB wait.
        const result = repository.submit(id, snapshot).then(
          (receipt) => ({ ok: true as const, receipt }),
          (error: unknown) => ({ ok: false as const, error }),
        );
        submission = result;
        await vi.waitFor(
          async () => {
            const [state] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
              SELECT EXISTS (
                SELECT 1 FROM pg_stat_activity
                WHERE ${pid} = ANY(pg_blocking_pids(pid))
              ) AS blocked
            `;
            expect(state.blocked).toBe(true);
          },
          { timeout: 1_500, interval: 25 },
        );
        release();
        await activation;
        const outcome = await result;
        if (!outcome.ok) throw outcome.error;
        expect(outcome.receipt).toBeNull();
        expect(await prisma.accountDeletionRequest.count({ where: { userId: id } })).toBe(0);
      } finally {
        release();
        await Promise.allSettled([activation, submission]);
        await prisma.accountDeletionRequest.deleteMany({ where: { userId: id } });
        await prisma.mfaAuthenticator.deleteMany({ where: { userId: id } });
        await prisma.user.deleteMany({ where: { id } });
      }
    }, 20_000);

    it('rejects stale confirmation snapshots after credential or account changes', async () => {
      const id = randomUUID();
      const passwords = app.get(PasswordHasher);
      const repository = app.get(AccountDeletionRequestsRepository);
      const originalHash = await passwords.hash(password);
      const replacementHash = await passwords.hash('Replacement test password!');
      await prisma.user.create({
        data: {
          id,
          email: `deletion-stale-${id}@example.test`,
          passwordHash: originalHash,
          emailVerified: true,
          role: 'ATHLETE',
        },
      });
      try {
        const original = await repository.findConfirmationCredentials(id);
        if (!original) throw new Error('Expected eligible fixture');
        await prisma.user.update({ where: { id }, data: { passwordHash: replacementHash } });
        await expect(repository.submit(id, original)).resolves.toBeNull();

        const beforeInvalidation = await repository.findConfirmationCredentials(id);
        if (!beforeInvalidation) throw new Error('Expected eligible fixture');
        await prisma.user.update({
          where: { id },
          data: { authInvalidatedAt: new Date('2026-01-01T00:00:00.000Z') },
        });
        await expect(repository.submit(id, beforeInvalidation)).resolves.toBeNull();

        const beforeSuspension = await repository.findConfirmationCredentials(id);
        if (!beforeSuspension) throw new Error('Expected eligible fixture');
        await prisma.user.update({ where: { id }, data: { status: 'SUSPENDED' } });
        await expect(repository.submit(id, beforeSuspension)).resolves.toBeNull();
        expect(await prisma.accountDeletionRequest.count({ where: { userId: id } })).toBe(0);

        await prisma.user.update({ where: { id }, data: { status: 'ACTIVE' } });
        const current = await repository.findConfirmationCredentials(id);
        if (!current) throw new Error('Expected eligible fixture');
        const receipt = await repository.submit(id, current);
        expect(receipt).toMatchObject({ id: expect.any(String), requestedAt: expect.any(Date) });
        expect(await prisma.accountDeletionRequest.count({ where: { userId: id } })).toBe(1);
      } finally {
        await prisma.accountDeletionRequest.deleteMany({ where: { userId: id } });
        await prisma.user.deleteMany({ where: { id } });
      }
    }, 20_000);
  },
);
