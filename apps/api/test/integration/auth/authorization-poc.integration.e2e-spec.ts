import { randomUUID } from 'node:crypto';

import { SessionService, TokenService } from '@nestjs/authentication';
import { AuthorizationModule, AuthorizationService, Policy } from '@nestjs/authorization';
import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Req,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ACCOUNT_CAPABILITIES_READER,
  type AccountCapabilities,
  type AccountCapabilitiesReader,
} from '#core/accounts/public-api';
import { createRequestDatabaseTiming } from '#common/request-context/request-database-timing';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

type Principal = { id: string };

@Policy()
class TrainerCandidate {
  read(user: Principal | null, current: AccountCapabilities) {
    return !!user && current.trainer && !current.admin;
  }
}

// Routes exist solely in this test application, not in AppModule or OpenAPI.
// Both paths perform the same canonical persisted capability lookup.
@Controller('authorization-poc')
class ComparisonController {
  constructor(
    @Inject(ACCOUNT_CAPABILITIES_READER) private readonly accounts: AccountCapabilitiesReader,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  @Get('baseline')
  async baseline(@Req() req: Request & { user: Principal }) {
    const timing = createRequestDatabaseTiming();
    return timing.run(async () => {
      const current = await this.accounts.getAccountCapabilities(req.user.id);
      if (!current.trainer || current.admin) throw new ForbiddenException();
      return { allowed: true, ...timing.finish() };
    });
  }

  @Get('candidate')
  async candidate(@Req() req: Request & { user: Principal }) {
    const timing = createRequestDatabaseTiming();
    return timing.run(async () => {
      const principal = { id: req.user.id };
      const current = await this.accounts.getAccountCapabilities(principal.id);
      await this.authorization.authorize(TrainerCandidate, 'read', principal, current);
      return { allowed: true, ...timing.finish() };
    });
  }
}

describe('AUTHZ02 isolated composition with real PostgreSQL and ordinary credentials', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId = '';
  let cookie = '';
  let bearer = '';
  const suffix = randomUUID();

  beforeAll(async () => {
    useTestDatabase();
    const database = new URL(process.env.TEST_DATABASE_URL!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname)) {
      throw new Error('AUTHZ02 requires loopback disposable PostgreSQL');
    }
    // Load real configuration only after the test database guard.
    const { AppModule } = await import('../../../src/app.module.js');
    const { AccountsModule } = await import('../../../src/core/accounts/accounts.module.js');
    const module = await Test.createTestingModule({
      imports: [AppModule, AccountsModule, AuthorizationModule.forRoot({ globalGuard: false })],
      controllers: [ComparisonController],
      providers: [TrainerCandidate],
    })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
    const user = await prisma.user.create({
      data: {
        email: 'authz-poc-' + suffix + '@example.test',
        passwordHash: 'fixture-hash',
        role: 'ATHLETE',
      },
      select: { id: true },
    });
    userId = user.id;
    await prisma.trainerProfile.create({
      data: { userId, isActive: true, approvedAt: new Date(), approvedById: userId },
    });
    const session = await app.get(SessionService).create(userId);
    cookie = session.cookie.split(';')[0]!;
    const tokens = await app.get(TokenService).issue(userId);
    bearer = 'Bearer ' + tokens.accessToken;
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma && userId) {
        await app.get(TokenService).revokeAll(userId);
        await app.get(SessionService).revokeAll(userId);
        await prisma.trainerProfile.deleteMany({ where: { userId } });
        await prisma.user.deleteMany({ where: { id: userId } });
      }
    } finally {
      await app?.close();
    }
  }, 30_000);

  it('preserves one capability read and equal positive database-driver call counts for cookie and JWT', async () => {
    const accounts = app.get<AccountCapabilitiesReader>(ACCOUNT_CAPABILITIES_READER);
    const read = vi.spyOn(accounts, 'getAccountCapabilities');
    try {
      for (const [header, credential] of [
        ['Cookie', cookie],
        ['Authorization', bearer],
      ]) {
        const baseline = await request(app.getHttpServer())
          .get('/authorization-poc/baseline')
          .set(header!, credential!)
          .expect(200);
        const candidate = await request(app.getHttpServer())
          .get('/authorization-poc/candidate')
          .set(header!, credential!)
          .expect(200);
        expect(baseline.body.databaseCallsStarted).toBeGreaterThan(0);
        expect(candidate.body.databaseCallsStarted).toBe(baseline.body.databaseCallsStarted);
        expect(candidate.body.databaseCallsFailed).toBe(0);
      }
      expect(read).toHaveBeenCalledTimes(4);
    } finally {
      read.mockRestore();
    }
  });

  it('observes persisted Trainer revocation through both paths without issuing new credentials', async () => {
    await prisma.trainerProfile.update({ where: { userId }, data: { isActive: false } });
    try {
      for (const path of ['baseline', 'candidate']) {
        for (const [header, credential] of [
          ['Cookie', cookie],
          ['Authorization', bearer],
        ]) {
          const response = await request(app.getHttpServer())
            .get('/authorization-poc/' + path)
            .set(header!, credential!)
            .expect(403);
          expect(response.body).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
        }
      }
    } finally {
      await prisma.trainerProfile.update({ where: { userId }, data: { isActive: true } });
    }
  });

  it('denies a guest and an actually revoked persisted session before capability authorization', async () => {
    for (const path of ['baseline', 'candidate']) {
      await request(app.getHttpServer())
        .get('/authorization-poc/' + path)
        .expect(401);
    }
    const disposable = await app.get(SessionService).create(userId);
    const revokedCookie = disposable.cookie.split(';')[0]!;
    expect(await app.get(SessionService).revoke(disposable.session.id, { userId })).toBe(true);
    for (const path of ['baseline', 'candidate']) {
      await request(app.getHttpServer())
        .get('/authorization-poc/' + path)
        .set('Cookie', revokedCookie)
        .expect(401);
    }
  });
});
