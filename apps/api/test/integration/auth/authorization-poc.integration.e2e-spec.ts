import { randomUUID } from 'node:crypto';

import { Authenticate, SessionService, TokenService } from '@nestjs/authentication';
import {
  AuthorizationGuard,
  AuthorizationModule,
  AuthorizationService,
  Can,
  Policy,
} from '@nestjs/authorization';
import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Req,
  UseGuards,
  type ExecutionContext,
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
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { hasAdminPermission } from '#common/rbac/admin-permissions';
import type { Role } from '#prisma/client';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { createRequestDatabaseTiming } from '#common/request-context/request-database-timing';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

type Principal = { id: string };
type RoutePrincipal = Principal & { role: Role };

@Policy()
class RealmCandidate {
  ordinary(user: RoutePrincipal | null) {
    return !!user && (user.role === 'ATHLETE' || user.role === 'TRAINER');
  }
  console(user: RoutePrincipal | null) {
    return !!user && hasAdminPermission(user.role, 'admin.console.read', user.id);
  }
}

@Controller('authorization-poc/admin')
@AdminCookieRoute()
@Authenticate({ providers: [AdminSessionCookieProvider] })
@UseGuards(AdminOriginGuard, AdminSessionPurposeGuard, AuthorizationGuard)
class AdminComparisonController {
  @Get()
  @Can(RealmCandidate, 'console')
  read() {
    return { allowed: true };
  }
}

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

  @Get('ordinary')
  @UseGuards(AuthorizationGuard)
  @Can(RealmCandidate, 'ordinary')
  ordinary() {
    return { allowed: true };
  }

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
  let adminId = '';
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
      imports: [
        AppModule,
        AccountsModule,
        AuthorizationModule.forRoot({
          globalGuard: false,
          getUser: (context: ExecutionContext) => {
            const user = context.switchToHttp().getRequest<{ user?: RoutePrincipal }>().user;
            return user ? { id: user.id, role: user.role } : null;
          },
        }),
      ],
      controllers: [ComparisonController, AdminComparisonController],
      providers: [TrainerCandidate, RealmCandidate],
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
      if (prisma && adminId) {
        await app.get(TokenService).revokeAll(adminId);
        await app.get(SessionService).revokeAll(adminId);
        await prisma.user.deleteMany({ where: { id: adminId } });
      }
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

  it('checks route-local policies after the actual ordinary and Admin authentication chain', async () => {
    const admin = await prisma.user.create({
      data: {
        email: 'authz-admin-' + suffix + '@example.test',
        passwordHash: 'fixture-hash',
        role: 'ADMIN',
      },
      select: { id: true },
    });
    adminId = admin.id;
    const sessions = app.get(AdminCookieAuthService).sessions;
    // Synthetic legacy password-only record, issued through the real cookie
    // session service. This does not claim TOTP or membership-v2 proof.
    const issued = await sessions.create(adminId, { metadata: { purpose: 'admin' } });
    const adminCookie = issued.cookie.split(';')[0]!;
    const ordinaryAdmin = await app.get(SessionService).create(adminId);
    const adminToken = 'Bearer ' + (await app.get(TokenService).issue(adminId)).accessToken;
    const http = request(app.getHttpServer());
    await http.get('/authorization-poc/admin').set('Cookie', adminCookie).expect(200);
    await http.get('/authorization-poc/ordinary').set('Cookie', cookie).expect(200);
    await http.get('/authorization-poc/ordinary').set('Authorization', bearer).expect(200);
    await http.get('/authorization-poc/ordinary').set('Authorization', adminToken).expect(403);
    await http.get('/authorization-poc/ordinary').set('Cookie', adminCookie).expect(401);
    await http
      .get('/authorization-poc/admin')
      .set('Cookie', ordinaryAdmin.cookie.split(';')[0]!)
      .expect(401);
    await http.get('/authorization-poc/admin').set('Authorization', adminToken).expect(401);
    await http.get('/authorization-poc/admin').set('Cookie', cookie).expect(401);
    await http.get('/authorization-poc/admin').expect(401);
    await http
      .get('/authorization-poc/admin')
      .set('Cookie', adminCookie)
      .set('Origin', 'https://foreign.invalid')
      .expect(403);
    await sessions.revoke(issued.session.id, { userId: adminId });
    await http.get('/authorization-poc/admin').set('Cookie', adminCookie).expect(401);
  });

  it('uses a fresh locked capability instead of an allowed stale preflight snapshot', async () => {
    const accounts = app.get<AccountCapabilitiesReader>(ACCOUNT_CAPABILITIES_READER);
    const authorization = app.get(AuthorizationService);
    const principal = { id: userId };
    const preflight = await accounts.getAccountCapabilities(userId);
    expect(await authorization.can(TrainerCandidate, 'read', principal, preflight)).toBe(true);
    await prisma.trainerProfile.update({ where: { userId }, data: { isActive: false } });
    try {
      await prisma.$transaction(async (tx) => {
        const current = await accounts.getAccountCapabilitiesForWrite(tx, userId);
        expect(current.trainer).toBe(false);
        expect(await authorization.can(TrainerCandidate, 'read', principal, current)).toBe(false);
        await expect(
          authorization.authorize(TrainerCandidate, 'read', principal, current),
        ).rejects.toThrow();
      });
    } finally {
      await prisma.trainerProfile.update({ where: { userId }, data: { isActive: true } });
    }
  });
});
