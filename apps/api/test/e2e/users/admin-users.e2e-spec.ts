import { enableUriVersioning } from '#common/http/uri-versioning';
import { createHash, randomUUID } from 'node:crypto';

import {
  AuthenticationRegistry,
  AuthenticationStorage,
  MfaService,
  PasswordHasher,
  Public,
} from '@nestjs/authentication';
import type { INestApplication } from '@nestjs/common';
import {
  StandardSchemaValidationPipe,
  ForbiddenException,
  Body,
  Controller,
  HttpCode,
  Module,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ModulesContainer } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { AdminAuthController } from '../../../src/interfaces/admin/authentication/controllers/admin-auth.controller.js';
import { AdminSessionsController } from '../../../src/interfaces/admin/authentication/controllers/admin-sessions.controller.js';
import { AdminMfaController } from '../../../src/interfaces/admin/authentication/controllers/admin-mfa.controller.js';
import { AdminSignOutController } from '../../../src/interfaces/admin/authentication/controllers/admin-sign-out.controller.js';
import { SessionsController } from '../../../src/interfaces/shared/authentication/controllers/sessions.controller.js';
import { SharedAuthenticationApiModule } from '../../../src/interfaces/shared/authentication/shared-authentication-api.module.js';
import { SignOutController } from '../../../src/interfaces/public/authentication/controllers/sign-out.controller.js';
import { AdminSessionPurposeGuard } from '../../../src/common/auth/admin-session-purpose.guard.js';
import { AdminAuthenticationApiModule } from '../../../src/interfaces/admin/authentication/admin-authentication-api.module.js';
import { AuthController } from '../../../src/interfaces/public/authentication/controllers/auth.controller.js';
import { PublicAuthenticationApiModule } from '../../../src/interfaces/public/authentication/public-authentication-api.module.js';
import { AdminOriginGuard } from '../../../src/common/auth/admin-origin.guard.js';
import { AdminAccountsApiModule } from '../../../src/interfaces/admin/accounts/admin-accounts-api.module.js';
import { AdminUsersController } from '../../../src/interfaces/admin/accounts/controllers/admin-users.controller.js';
import { AccountsModule } from '../../../src/core/accounts/accounts.module.js';
import { UsersRepository } from '../../../src/core/accounts/repositories/users.repository.js';
import {
  ADMIN_MEMBERSHIP_READER,
  AdminUsersReadService,
  type AdminMembershipReader,
} from '../../../src/core/accounts/public-api.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { AdminMfaChallengeService } from '../../../src/core/authentication/services/admin-mfa-challenge.service.js';
import { AdminMfaEnrollmentService } from '../../../src/core/authentication/services/admin-mfa-enrollment.service.js';
import { AdminAuthenticationEvents } from '../../../src/core/authentication/services/admin-authentication-events.service.js';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { PrismaMfaStore } from '../../../src/core/authentication/stores/prisma-mfa.store.js';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { PrismaTokenStore } from '../../../src/core/authentication/stores/prisma-token.store.js';
import { AuthenticationModule } from '../../../src/core/authentication/authentication.module.js';
import {
  AdminSessionFacade,
  AdminSignInService,
  CredentialsService,
  AuthHttpQuotaFacade,
  AccountRecoveryRateLimitGuard,
  VerificationResendRateLimitGuard,
} from '../../../src/core/authentication/public-api.js';
import { TokenCleanupService } from '../../../src/core/authentication/services/token-cleanup.service.js';
import { SessionAuth } from '../../../src/core/authentication/providers/session-auth.provider.js';
import { JwtAuth } from '../../../src/core/authentication/providers/jwt-auth.provider.js';
import { AdminSessionAuth } from '../../../src/core/authentication/providers/admin-session-auth.provider.js';
import { EmailVerificationMailer } from '../../../src/core/authentication/mailers/email-verification.mailer.js';
import { PasswordResetMailer } from '../../../src/core/authentication/mailers/password-reset.mailer.js';
import { PasswordResetController } from '../../../src/interfaces/public/authentication/controllers/password-reset.controller.js';
import { TokensController } from '../../../src/interfaces/public/authentication/controllers/tokens.controller.js';
import { EmailVerificationController } from '../../../src/interfaces/public/authentication/controllers/email-verification.controller.js';
import { EmailVerificationResendController } from '../../../src/interfaces/shared/authentication/controllers/email-verification-resend.controller.js';

import { createMfaEncryptionOptions } from '../../../src/common/config/mfa-keyring.config.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { codeAt, confirmPreviousTotpStep } from '../../utility/totp-code.js';

// Test-only consumer: prove route-scoped guards resolve the exported facade
// from AuthenticationModule without re-registering Auth stores or throttle internals.
@Controller('auth/boundary-probe')
class AuthBoundaryProbeController {
  constructor(
    readonly credentials: CredentialsService,
    readonly adminSignIn: AdminSignInService,
    readonly sessions: AdminSessionFacade,
  ) {}

  @Public()
  @UseGuards(AccountRecoveryRateLimitGuard)
  @Post('recovery')
  @HttpCode(204)
  recovery(@Body() _body: { email: string }) {}

  @Public()
  @UseGuards(VerificationResendRateLimitGuard)
  @Post('resend')
  @HttpCode(204)
  resend() {}
}

@Module({ imports: [AuthenticationModule], controllers: [AuthBoundaryProbeController] })
class AuthBoundaryProbeModule {}

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('GET /admin/users (HTTP + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;
  const operatorId = randomUUID();
  const priorAllowlist = process.env.SUPERADMIN_USER_IDS;
  const suffix = randomUUID();
  const password = 'StrongPassword123!';
  const ids: string[] = [];
  const cookies: Record<string, string> = {};

  async function seedAccount(
    key: string,
    role: 'ATHLETE' | 'TRAINER' | 'ADMIN',
    deletedAt?: Date,
    id = randomUUID(),
  ) {
    const email = `admin-list-${key}-${suffix}@example.test`;
    const hash = await app.get(PasswordHasher).hash(password);
    const account = await prisma.user.create({
      data: {
        id,
        email,
        role,
        passwordHash: hash,
        emailVerified: true,
        ...(deletedAt ? { deletedAt } : {}),
      },
      select: { id: true, email: true },
    });
    ids.push(account.id);
    if (!deletedAt) {
      const signIn = await request(app.getHttpServer())
        .post(role === 'ADMIN' ? '/auth/admin-login' : '/auth/login')
        .send({ email, password });
      expect(signIn.status).toBe(200);
      const raw = signIn.headers['set-cookie'];
      const setCookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const cookie = setCookies
        .map((value) => value.split(';', 1)[0] ?? '')
        .find((value) => value.startsWith(role === 'ADMIN' ? '__Host-admin-sid=' : '__Host-sid='));
      if (!cookie) throw new Error('Expected session cookie');
      cookies[key] = cookie;
    }
    return account;
  }

  beforeAll(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Admin authorization rehearsal requires disposable loopback PostgreSQL');
    process.env.SUPERADMIN_USER_IDS = operatorId;

    const moduleRef = await Test.createTestingModule({
      imports: [await ConfigModule.forRoot({ isGlobal: true }), AppModule, AuthBoundaryProbeModule],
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

    await seedAccount('operator', 'ADMIN', undefined, operatorId);
    await seedAccount('plain-admin', 'ADMIN');
    await seedAccount('athlete', 'ATHLETE');
    await seedAccount('trainer', 'TRAINER');
    const suspended = await seedAccount('suspended', 'ATHLETE');
    await prisma.user.update({ where: { id: suspended.id }, data: { status: 'SUSPENDED' } });
    await seedAccount('deleted', 'ATHLETE', new Date());
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma && ids.length) {
        await prisma.outboxEvent.deleteMany({ where: { actorUserId: { in: ids } } });
        await prisma.mfaLifecycleAudit.deleteMany({ where: { userId: { in: ids } } });
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      await app?.close();
      if (priorAllowlist === undefined) delete process.env.SUPERADMIN_USER_IDS;
      else process.env.SUPERADMIN_USER_IDS = priorAllowlist;
    }
  }, 20_000);

  it('serves aggregate dashboard metrics only to the authorized Admin cookie realm', async () => {
    const schema = (
      await import('../../../src/interfaces/admin/dashboard/admin-dashboard-metrics.response.js')
    ).adminDashboardMetricsResponseSchema;
    for (const path of ['/admin/dashboard/metrics', '/v1/admin/dashboard/metrics']) {
      const denied = await request(app.getHttpServer()).get(path).expect(401);
      expect(denied.headers['cache-control']).toBe('no-store');
      await request(app.getHttpServer()).get(path).set('Cookie', cookies.athlete!).expect(401);
      const forbidden = await request(app.getHttpServer())
        .get(path)
        .set('Cookie', cookies['plain-admin']!)
        .expect(403);
      expect(forbidden.body).toMatchObject({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Insufficient administrative permissions',
      });
      expect(forbidden.headers['cache-control']).toBe('no-store');
      expect(forbidden.headers['x-request-id']).toBe(forbidden.body.requestId);
      await request(app.getHttpServer())
        .get(path)
        .set('Cookie', cookies.operator!)
        .set('Origin', 'https://untrusted.example.test')
        .expect(403);
      const result = await request(app.getHttpServer())
        .get(path)
        .set('Cookie', cookies.operator!)
        .expect(200);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(schema.safeParse(result.body).success).toBe(true);
      expect(result.body.registrations.total).toBeGreaterThanOrEqual(1);
      expect(Date.parse(result.body.window.toExclusive) - Date.parse(result.body.window.from)).toBe(
        30 * 86_400_000,
      );
    }
  });

  it('rechecks metrics permission on both URI forms without reissuing the Admin cookie', async () => {
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    try {
      config.set('SUPERADMIN_USER_IDS', '');
      for (const path of ['/admin/dashboard/metrics', '/v1/admin/dashboard/metrics']) {
        const denied = await request(app.getHttpServer())
          .get(path)
          .set('Cookie', cookies.operator!)
          .expect(403);
        expect(denied.body).toMatchObject({
          code: 'FORBIDDEN',
          message: 'Insufficient administrative permissions',
        });
      }
    } finally {
      config.set('SUPERADMIN_USER_IDS', previous);
    }
    await request(app.getHttpServer())
      .get('/admin/dashboard/metrics')
      .set('Cookie', cookies.operator!)
      .expect(200);
  });

  it('observes real membership drift without switching Admin session authority', async () => {
    const config = app.get(ConfigService);
    const previous = config.get('ADMIN_MEMBERSHIP_SHADOW_MODE');
    const reader = app.get<AdminMembershipReader>(ADMIN_MEMBERSHIP_READER);
    const compare = vi.spyOn(reader, 'compareLegacyPermissions');
    const athlete = await prisma.user.findUniqueOrThrow({
      where: { email: `admin-list-athlete-${suffix}@example.test` },
      select: { id: true, email: true },
    });
    try {
      config.set('ADMIN_MEMBERSHIP_SHADOW_MODE', 'off');
      expect(
        (
          await request(app.getHttpServer())
            .get('/auth/admin-session')
            .set('Cookie', cookies.operator!)
        ).status,
      ).toBe(200);
      expect(compare).not.toHaveBeenCalled();

      config.set('ADMIN_MEMBERSHIP_SHADOW_MODE', 'compare');
      expect(
        (
          await request(app.getHttpServer())
            .get('/auth/admin-session')
            .set('Cookie', cookies.operator!)
        ).status,
      ).toBe(200);
      expect(compare).toHaveBeenCalledExactlyOnceWith(operatorId);
      const legacy = await compare.mock.results[0]!.value;
      expect(legacy.legacyOnly).toContain('admin.accounts.read');
      expect(legacy.membershipOnly).toEqual([]);

      await prisma.adminMembership.create({
        data: {
          userId: athlete.id,
          role: 'SUPER_ADMIN',
          status: 'ACTIVE',
          origin: 'EXPLICIT_ASSIGNMENT',
          grantedAt: new Date(),
          grantedById: operatorId,
        },
      });
      const rejected = await request(app.getHttpServer())
        .post('/auth/admin-login')
        .send({ email: athlete.email, password });
      expect(rejected.status).toBe(401);
      expect(rejected.headers['set-cookie']).toBeUndefined();
      expect(compare).toHaveBeenLastCalledWith(athlete.id);
      const persisted = await compare.mock.results.at(-1)!.value;
      expect(persisted.legacyOnly).toEqual([]);
      expect(persisted.membershipOnly).toContain('admin.accounts.read');
      const beforeOrdinary = compare.mock.calls.length;
      expect(
        (await request(app.getHttpServer()).get('/users/me').set('Cookie', cookies.athlete!))
          .status,
      ).toBe(200);
      expect(compare).toHaveBeenCalledTimes(beforeOrdinary);
    } finally {
      compare.mockRestore();
      config.set('ADMIN_MEMBERSHIP_SHADOW_MODE', previous);
      await prisma.adminMembership.deleteMany({ where: { userId: athlete.id } });
    }
  });

  it('registers the directory controller once in the Admin API module with a shared Users provider', () => {
    const modules = app.get(ModulesContainer);
    const owners = [...modules.values()].filter((module) =>
      module.controllers.has(AdminUsersController),
    );
    expect(owners.map((module) => module.metatype)).toEqual([AdminAccountsApiModule]);
    const featureProvider = app.select(AccountsModule).get(AdminUsersReadService, { strict: true });
    expect(featureProvider).toBeInstanceOf(AdminUsersReadService);
    expect(
      app.select(AdminAccountsApiModule).get(AdminUsersController, { strict: true }),
    ).toBeInstanceOf(AdminUsersController);
    expect(
      [...modules.values()].filter((module) => module.metatype === AccountsModule),
    ).toHaveLength(1);
  });

  it('owns ordinary and Admin login in distinct audience modules with one Admin sign-in provider', () => {
    const modules = [...app.get(ModulesContainer).values()];
    expect(
      modules
        .filter((module) => module.controllers.has(AuthController))
        .map((module) => module.metatype),
    ).toEqual([PublicAuthenticationApiModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(AdminAuthController))
        .map((module) => module.metatype),
    ).toEqual([AdminAuthenticationApiModule]);
    expect(
      modules
        .filter((module) => module.providers.has(AdminSignInService))
        .map((module) => module.metatype),
    ).toEqual([AuthenticationModule]);
    expect(
      app.select(AdminAuthenticationApiModule).get(AdminAuthController, { strict: true }),
    ).toBeInstanceOf(AdminAuthController);
    expect(
      app.select(PublicAuthenticationApiModule).get(AuthController, { strict: true }),
    ).toBeInstanceOf(AuthController);
    expect(
      modules
        .find((module) => module.metatype === AdminAuthenticationApiModule)
        ?.injectables.has(AdminOriginGuard),
    ).toBe(true);
  });

  it('owns Admin sessions in the Admin API and ordinary sessions in Shared API without duplicating guards in core', async () => {
    const modules = [...app.get(ModulesContainer).values()];
    expect(
      modules
        .filter((module) => module.controllers.has(AdminSessionsController))
        .map((module) => module.metatype),
    ).toEqual([AdminAuthenticationApiModule]);
    expect(
      modules
        .filter((module) => module.controllers.has(SessionsController))
        .map((module) => module.metatype),
    ).toEqual([SharedAuthenticationApiModule]);
    expect(
      app.select(AdminAuthenticationApiModule).get(AdminSessionsController, { strict: true }),
    ).toBeInstanceOf(AdminSessionsController);
    expect(
      modules
        .filter((module) => module.controllers.has(SignOutController))
        .map((module) => module.metatype),
    ).toEqual([PublicAuthenticationApiModule]);
    expect(
      app.select(PublicAuthenticationApiModule).get(SignOutController, { strict: true }),
    ).toBeInstanceOf(SignOutController);
    expect(
      app.select(SharedAuthenticationApiModule).get(SessionsController, { strict: true }),
    ).toBeInstanceOf(SessionsController);
    const core = modules.find((module) => module.metatype === AuthenticationModule);
    expect(core?.controllers.size).toBe(0);
    const admin = modules.find((module) => module.metatype === AdminAuthenticationApiModule);
    for (const guard of [AdminOriginGuard, AdminSessionPurposeGuard]) {
      expect(core?.providers.has(guard)).toBe(false);
      expect(core?.injectables.has(guard)).toBe(false);
      expect(admin?.injectables.has(guard)).toBe(true);
    }
    for (const [method, path] of [
      ['get', '/auth/admin-session'],
      ['post', '/auth/admin-sessions/revoke-all'],
      ['post', '/auth/admin-sign-out'],
      ['get', '/auth/sessions'],
      ['delete', '/auth/sessions/not-owned'],
      ['post', '/auth/sign-out-everywhere'],
      ['post', '/auth/sign-out'],
    ] as const) {
      const denied = await request(app.getHttpServer())[method](path).expect(401);
      expect(denied.headers['cache-control']).toBe('no-store');
    }
  });

  it('preserves all Auth audience owners and the actual ordered authentication registry', () => {
    const modules = [...app.get(ModulesContainer).values()];
    const core = app.select(AuthenticationModule);
    const owners = [
      [
        PublicAuthenticationApiModule,
        [
          AuthController,
          PasswordResetController,
          TokensController,
          EmailVerificationController,
          SignOutController,
        ],
      ],
      [SharedAuthenticationApiModule, [EmailVerificationResendController, SessionsController]],
      [
        AdminAuthenticationApiModule,
        [AdminAuthController, AdminSessionsController, AdminSignOutController, AdminMfaController],
      ],
    ] as const;
    expect(modules.filter((module) => module.metatype === AuthenticationModule)).toHaveLength(1);
    expect(
      modules.find((module) => module.metatype === AuthenticationModule)?.controllers.size,
    ).toBe(0);
    for (const [owner, controllers] of owners) {
      const instances = modules.filter((module) => module.metatype === owner);
      expect(instances).toHaveLength(1);
      expect(instances[0]?.controllers.size).toBe(controllers.length);
      for (const controller of controllers) {
        expect(
          modules
            .filter((module) => module.controllers.has(controller))
            .map((module) => module.metatype),
        ).toEqual([owner]);
      }
    }

    const registry = app.get(AuthenticationRegistry);
    const chain = [SessionAuth, JwtAuth, AdminSessionAuth] as const;
    expect(registry.providers).toHaveLength(chain.length);
    for (const [index, provider] of chain.entries()) {
      expect(registry.providers[index]).toBe(core.get(provider, { strict: true }));
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([AuthenticationModule]);
    }
    expect(registry.handler('emailVerification')).toBe(
      core.get(EmailVerificationMailer, { strict: true }),
    );
    expect(registry.handler('passwordReset')).toBe(core.get(PasswordResetMailer, { strict: true }));
    const storage = app.get(AuthenticationStorage);
    expect(storage.sessions).toBe(core.get(PrismaSessionStore, { strict: true }));
    expect(storage.refreshTokens).toBe(core.get(PrismaTokenStore, { strict: true }));
    expect(storage.emailTokens).toBe(core.get(PrismaTokenStore, { strict: true }));
    expect(storage.mfa).toBe(core.get(PrismaMfaStore, { strict: true }));
    for (const provider of [AuthenticationRegistry, AuthenticationStorage]) {
      expect(modules.filter((module) => module.providers.has(provider))).toHaveLength(1);
    }
    for (const provider of [EmailVerificationMailer, PasswordResetMailer, TokenCleanupService]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([AuthenticationModule]);
    }
  });

  it('owns the Admin session facade and private Auth lifecycle providers exactly once', () => {
    const modules = [...app.get(ModulesContainer).values()];
    expect(modules.filter((module) => module.metatype === AuthenticationModule)).toHaveLength(1);
    for (const provider of [
      AdminSessionFacade,
      PrismaSessionStore,
      PrismaTokenStore,
      PrismaMfaStore,
      AdminCookieAuthService,
      TokenCleanupService,
    ]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([AuthenticationModule]);
    }
    expect(
      app.select(AuthenticationModule).get(AdminSessionFacade, { strict: true }),
    ).toBeInstanceOf(AdminSessionFacade);
  });

  it('resolves exported credential and Admin commands and route guards in a separate consumer module', async () => {
    const probe = app
      .select(AuthBoundaryProbeModule)
      .get(AuthBoundaryProbeController, { strict: true });
    const auth = app.select(AuthenticationModule);
    expect(probe.credentials).toBe(auth.get(CredentialsService, { strict: true }));
    expect(probe.adminSignIn).toBe(auth.get(AdminSignInService, { strict: true }));
    expect(probe.sessions).toBe(auth.get(AdminSessionFacade, { strict: true }));
    const modules = [...app.get(ModulesContainer).values()];
    for (const provider of [CredentialsService, AdminSignInService, AuthHttpQuotaFacade]) {
      expect(
        modules.filter((module) => module.providers.has(provider)).map((module) => module.metatype),
      ).toEqual([AuthenticationModule]);
    }
    const email = `boundary-probe-${randomUUID()}@example.test`;
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/auth/boundary-probe/recovery')
        .send({ email })
        .expect(204);
    }
    await request(app.getHttpServer())
      .post('/auth/boundary-probe/recovery')
      .send({ email })
      .expect(429);
    await request(app.getHttpServer()).post('/auth/boundary-probe/resend').expect(401);
  });

  const list = (cookie: string, query: Record<string, string> = {}) =>
    request(app.getHttpServer()).get('/admin/users').query(query).set('Cookie', cookie);

  async function loginOperator(path: '/auth/login' | '/auth/admin-login') {
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const signed = await request(app.getHttpServer()).post(path).send({
      email: operator.email,
      password,
    });
    expect(signed.status).toBe(200);
    const raw = signed.headers['set-cookie'];
    const headers = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const cookieHeader = headers.find((value) =>
      value.startsWith(path === '/auth/admin-login' ? '__Host-admin-sid=' : '__Host-sid='),
    );
    expect(cookieHeader).toBeTruthy();
    const cookie = cookieHeader!.split(';', 1)[0]!;
    const id = createHash('sha256').update(cookie.split('=', 2)[1]!).digest('base64url');
    const row = await prisma.session.findUniqueOrThrow({ where: { id } });
    return { cookie, cookieHeader: cookieHeader!, id, row };
  }

  it.each(['/admin/users', `/admin/users/${operatorId}`])(
    'keeps the v1 %s response and Admin-cookie boundary equivalent',
    async (path) => {
      const http = request(app.getHttpServer());
      const legacy = await http.get(path).set('Cookie', cookies.operator!).expect(200);
      const versioned = `/v1${path}`;
      const result = await http
        .get(versioned)
        .set('Cookie', cookies.operator!)
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(result.body).toEqual(legacy.body);
      await http.get(versioned).expect(401);
      await http.get(versioned).set('Cookie', cookies.athlete!).expect(401);
      for (const route of [path, versioned]) {
        const denied = await http.get(route).set('Cookie', cookies['plain-admin']!).expect(403);
        expect(denied.body).toMatchObject({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Insufficient administrative permissions',
        });
        expect(denied.headers['cache-control']).toContain('no-store');
        expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
      }
      await http
        .get(versioned)
        .set('Cookie', cookies.operator!)
        .set('Origin', 'https://untrusted-admin-origin.invalid')
        .expect(403);
      await http.get(`/v2${path}`).set('Cookie', cookies.operator!).expect(404);
    },
  );

  it('enforces Admin-only request origin on login, session inspection and admin directory', async () => {
    const config = app.get(ConfigService);
    const expected = new URL(
      config.get<string>('ADMIN_APP_URL') ?? config.getOrThrow<string>('APP_URL'),
    ).origin;
    const untrusted = 'https://untrusted-admin-origin.invalid';
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });

    const login = (origin: string) =>
      request(app.getHttpServer())
        .post('/auth/admin-login')
        .set('Origin', origin)
        .send({ email: operator.email, password });

    expect((await login(untrusted)).status).toBe(403);
    expect((await login(expected)).status).toBe(200);
    // Ordinary user login is intentionally outside the Admin-origin policy.
    expect(
      (
        await request(app.getHttpServer())
          .post('/auth/login')
          .set('Origin', expected)
          .send({ email: operator.email, password })
      ).status,
    ).toBe(200);

    const check = () =>
      request(app.getHttpServer()).get('/auth/admin-session').set('Cookie', cookies.operator!);
    expect((await check()).status).toBe(200); // Next SSR is originless.
    expect((await check().set('Origin', expected)).status).toBe(200);
    expect((await check().set('Origin', untrusted)).status).toBe(403);
    expect((await check().set('Origin', 'null')).status).toBe(403);
    expect((await check().set('Sec-Fetch-Site', 'cross-site')).status).toBe(403);
    expect((await check().set('Referer', untrusted + '/x')).status).toBe(403);
    expect((await check().set('Referer', expected + '/users')).status).toBe(200);

    expect(
      (
        await request(app.getHttpServer())
          .get('/admin/users')
          .set('Cookie', cookies.operator!)
          .set('Origin', untrusted)
      ).status,
    ).toBe(403);
    const existing = await prisma.session.count({
      where: { userId: operatorId, metadata: { path: ['purpose'], equals: 'admin' } },
    });
    const deniedRevocation = await request(app.getHttpServer())
      .post('/auth/admin-sessions/revoke-all')
      .set('Cookie', cookies.operator!)
      .set('Origin', untrusted);
    expect([401, 403]).toContain(deniedRevocation.status);
    expect(
      await prisma.session.count({
        where: { userId: operatorId, metadata: { path: ['purpose'], equals: 'admin' } },
      }),
    ).toBe(existing);
  });

  it('publishes Admin login and successful sign-out once through the owned event stream', async () => {
    const publisher = app
      .select(AuthenticationModule)
      .get(AdminAuthenticationEvents, { strict: true });
    const received = vi.fn();
    const subscription = publisher.events$.subscribe(received);
    try {
      const { cookie, id } = await loginOperator('/auth/admin-login');
      expect(received.mock.calls).toEqual([
        [
          {
            type: 'sign-in',
            userId: operatorId,
            sessionId: id,
            method: 'password',
            metadata: { purpose: 'admin' },
          },
        ],
      ]);
      await request(app.getHttpServer())
        .post('/auth/admin-sign-out')
        .set('Cookie', cookie)
        .expect(204);
      expect(received.mock.calls[1]).toEqual([
        { type: 'sign-out', userId: operatorId, sessionId: id },
      ]);
      await request(app.getHttpServer())
        .post('/auth/admin-sign-out')
        .set('Cookie', cookie)
        .expect(401);
      expect(received).toHaveBeenCalledTimes(2);
    } finally {
      subscription.unsubscribe();
    }
  });

  it('denies revoked legacy operator login and stale cookies without changing ordinary admission', async () => {
    const grantor = await prisma.user.findUniqueOrThrow({
      where: { email: `admin-list-athlete-${suffix}@example.test` },
    });
    const operator = await prisma.user.findUniqueOrThrow({ where: { id: operatorId } });
    const ordinary = await loginOperator('/auth/login');
    const legacy = await loginOperator('/auth/admin-login');
    const membership = await prisma.adminMembership.create({
      data: { userId: operatorId, origin: 'LEGACY_ADMIN_INVENTORY' },
    });
    try {
      expect(membership.status).toBe('PENDING_REVIEW');
      const pendingReview = await loginOperator('/auth/admin-login');
      await list(pendingReview.cookie).expect(200);
      await prisma.adminMembership.update({
        where: { userId: operatorId },
        data: {
          status: 'ACTIVE',
          role: 'SUPER_ADMIN',
          origin: 'EXPLICIT_ASSIGNMENT',
          grantedAt: new Date(),
          grantedById: grantor.id,
        },
      });
      const active = await loginOperator('/auth/admin-login');
      await list(active.cookie).expect(200);
      const stale = await prisma.session.findUniqueOrThrow({ where: { id: active.id } });
      // Deliberately leave old rows behind to test admission independently of writer cleanup.
      await prisma.adminMembership.update({
        where: { userId: operatorId },
        data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantor.id },
      });
      const count = await prisma.session.count({ where: { userId: operatorId } });
      const denied = await request(app.getHttpServer())
        .post('/auth/admin-login')
        .send({ email: operator.email, password })
        .expect(401);
      expect(denied.body.message).toBe('Invalid credentials');
      expect(denied.headers['set-cookie']).toBeUndefined();
      expect(await prisma.session.count({ where: { userId: operatorId } })).toBe(count);
      for (const cookie of [legacy.cookie, pendingReview.cookie, active.cookie]) {
        await request(app.getHttpServer())
          .get('/auth/admin-session')
          .set('Cookie', cookie)
          .expect(401);
        await list(cookie).expect(401);
      }
      expect(
        (await prisma.session.findUniqueOrThrow({ where: { id: active.id } })).lastActiveAt,
      ).toEqual(stale.lastActiveAt);
      await request(app.getHttpServer())
        .get('/users/me')
        .set('Cookie', ordinary.cookie)
        .expect(200);
      await loginOperator('/auth/login');
    } finally {
      await prisma.adminMembership.deleteMany({ where: { userId: operatorId } });
    }
  });

  it('intersects active persisted permissions with existing legacy routes without granting new rights', async () => {
    const grantor = await prisma.user.findUniqueOrThrow({
      where: { email: `admin-list-athlete-${suffix}@example.test` },
    });
    const plain = await prisma.user.findUniqueOrThrow({
      where: { email: `admin-list-plain-admin-${suffix}@example.test` },
    });
    const paths = [
      '/admin/users',
      `/admin/users/${grantor.id}`,
      '/admin/dashboard/metrics',
      '/admin/trainer-applications',
      '/admin/notifications',
      '/admin/notifications/unread-count',
    ].flatMap((path) => [path, '/v1' + path]);
    const operator = await loginOperator('/auth/admin-login');
    const ordinary = await loginOperator('/auth/login');
    await prisma.adminMembership.createMany({
      data: [
        {
          userId: operatorId,
          status: 'ACTIVE',
          role: 'SUPER_ADMIN',
          origin: 'EXPLICIT_ASSIGNMENT',
          grantedAt: new Date(),
          grantedById: grantor.id,
        },
        {
          userId: plain.id,
          status: 'ACTIVE',
          role: 'SUPER_ADMIN',
          origin: 'EXPLICIT_ASSIGNMENT',
          grantedAt: new Date(),
          grantedById: grantor.id,
        },
      ],
    });
    try {
      for (const path of paths) {
        await request(app.getHttpServer()).get(path).set('Cookie', operator.cookie).expect(200);
        await request(app.getHttpServer())
          .get(path)
          .set('Cookie', cookies['plain-admin']!)
          .expect(403);
      }
      // Leave the old cookie physically present, independent of writer cleanup.
      await prisma.adminMembership.update({
        where: { userId: operatorId },
        data: { role: 'ADMIN' },
      });
      await request(app.getHttpServer())
        .get('/auth/admin-session')
        .set('Cookie', operator.cookie)
        .expect(200);
      await loginOperator('/auth/admin-login');
      for (const path of paths) {
        const denied = await request(app.getHttpServer())
          .get(path)
          .set('Cookie', operator.cookie)
          .expect(403);
        expect(denied.body).not.toHaveProperty('data');
        expect(denied.body).not.toHaveProperty('count');
        expect(denied.headers['cache-control']).toContain('no-store');
      }
      for (const path of ['/admin/notifications/read-all', '/v1/admin/notifications/read-all']) {
        await request(app.getHttpServer()).post(path).set('Cookie', operator.cookie).expect(403);
      }
      await prisma.adminMembership.update({
        where: { userId: operatorId },
        data: { role: 'MODERATOR' },
      });
      const rejected = await request(app.getHttpServer())
        .post('/auth/admin-login')
        .send({
          email: (await prisma.user.findUniqueOrThrow({ where: { id: operatorId } })).email,
          password,
        })
        .expect(401);
      expect(rejected.headers['set-cookie']).toBeUndefined();
      await request(app.getHttpServer())
        .get('/auth/admin-session')
        .set('Cookie', operator.cookie)
        .expect(401);
      await request(app.getHttpServer())
        .get('/users/me')
        .set('Cookie', ordinary.cookie)
        .expect(200);
    } finally {
      await prisma.adminMembership.deleteMany({
        where: { userId: { in: [operatorId, plain.id] } },
      });
    }
  });

  it('persists an 8h absolute Admin expiry and issues the same bounded cookie lifetime', async () => {
    const { cookie, cookieHeader, row } = await loginOperator('/auth/admin-login');
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(8 * 60 * 60 * 1000);
    const age = Number(cookieHeader.match(/Max-Age=(\d+)/)?.[1]);
    expect(age).toBeGreaterThanOrEqual(8 * 60 * 60 - 2);
    expect(age).toBeLessThanOrEqual(8 * 60 * 60);
    const alive = await request(app.getHttpServer())
      .get('/auth/admin-session')
      .set('Cookie', cookie);
    expect(alive.status).toBe(200);
  });

  it('denies an Admin cookie idle for 15 minutes before activity can refresh it', async () => {
    const { id, cookie } = await loginOperator('/auth/admin-login');
    const expiredActivity = new Date(Date.now() - 16 * 60 * 1000);
    await prisma.session.update({ where: { id }, data: { lastActiveAt: expiredActivity } });
    const denied = await request(app.getHttpServer())
      .get('/auth/admin-session')
      .set('Cookie', cookie);
    expect(denied.status).toBe(401);
    const guarded = await list(cookie);
    expect(guarded.status).toBe(401);
    const unchanged = await prisma.session.findUniqueOrThrow({ where: { id } });
    expect(unchanged.lastActiveAt).toEqual(expiredActivity);
  });

  it('rejects a legacy Admin-purpose row beyond 8h even when its persisted expiresAt is later', async () => {
    const { cookie, id } = await loginOperator('/auth/admin-login');
    await prisma.session.update({
      where: { id },
      data: {
        createdAt: new Date(Date.now() - 9 * 60 * 60 * 1000),
        lastActiveAt: new Date(),
        expiresAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      },
    });
    const denied = await request(app.getHttpServer())
      .get('/auth/admin-session')
      .set('Cookie', cookie);
    expect(denied.status).toBe(401);
  });

  it('preserves ordinary 7d/1d cookies and ordinary profile access after 16m idle', async () => {
    const { cookie, id, row } = await loginOperator('/auth/login');
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
    await prisma.session.update({
      where: { id },
      data: { lastActiveAt: new Date(Date.now() - 16 * 60 * 1000) },
    });
    const profile = await request(app.getHttpServer()).get('/users/me').set('Cookie', cookie);
    expect(profile.status).toBe(200);
    expect(profile.body.id).toBe(operatorId);
    expect((await list(cookie)).status).toBe(401);
  });

  it('rejects anonymous 401 and all non-operator roles 403 without leaking records', async () => {
    const anonymous = await request(app.getHttpServer()).get('/admin/users');
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers['cache-control']).toContain('no-store');
    for (const key of ['plain-admin', 'athlete', 'trainer']) {
      const response = await list(cookies[key]!);
      expect(response.status).toBe(key === 'plain-admin' ? 403 : 401);
      expect(JSON.stringify(response.body)).not.toContain(`admin-list-athlete-${suffix}`);
      expect(response.headers['cache-control']).toContain('no-store');
    }
  });

  it('refuses ordinary login cookies for privileged Admin routes and supports explicit admin-purpose login', async () => {
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const ordinary = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: operator.email, password });
    expect(ordinary.status).toBe(200);
    const normalCookies = ordinary.headers['set-cookie'];
    const normal = (
      Array.isArray(normalCookies) ? normalCookies : normalCookies ? [normalCookies] : []
    )
      .map((value) => value.split(';', 1)[0] ?? '')
      .find((value) => value.startsWith('__Host-sid='));
    expect(normal).toBeTruthy();

    const oldSession = await request(app.getHttpServer())
      .get('/auth/admin-session')
      .set('Cookie', normal!);
    expect(oldSession.status).toBe(401);
    expect(oldSession.headers['cache-control']).toContain('no-store');
    expect((await list(normal!)).status).toBe(401);

    const liveSession = await request(app.getHttpServer())
      .get('/auth/admin-session')
      .set('Cookie', cookies.operator!);
    expect(liveSession.status).toBe(200);
    expect(liveSession.body).toEqual({ id: operatorId, role: 'ADMIN' });
    expect(liveSession.headers['cache-control']).toContain('no-store');

    const active = await prisma.session.findMany({
      where: { userId: operatorId },
      select: { metadata: true },
    });
    expect(
      active.some((row) => {
        const metadata = row.metadata;
        return (
          typeof metadata === 'object' &&
          metadata !== null &&
          !Array.isArray(metadata) &&
          metadata['purpose'] === 'admin'
        );
      }),
    ).toBe(true);
  });

  it('rejects cross-realm cookie renaming and isolates mixed-account cookies', async () => {
    const ordinary = await loginOperator('/auth/login');
    const misplaced = await loginOperator('/auth/admin-login');
    const http = request(app.getHttpServer());
    await http
      .get('/auth/admin-session')
      .set('Cookie', ordinary.cookie.replace('__Host-sid=', '__Host-admin-sid='))
      .expect(401);
    await http
      .get('/users/me')
      .set('Cookie', misplaced.cookie.replace('__Host-admin-sid=', '__Host-sid='))
      .expect(401);
    // The ordinary library provider discards a rejected session. Use a
    // separate Admin session to test valid coexistence and scoped logout.
    expect(await prisma.session.findUnique({ where: { id: misplaced.id } })).toBeNull();
    const elevated = await loginOperator('/auth/admin-login');
    const athlete = await prisma.user.findFirstOrThrow({
      where: { email: { contains: 'admin-list-athlete-' + suffix } },
      select: { id: true },
    });
    const combined = cookies.athlete! + '; ' + elevated.cookie;
    expect((await http.get('/users/me').set('Cookie', combined).expect(200)).body.id).toBe(
      athlete.id,
    );
    expect(
      (await http.get('/auth/admin-session').set('Cookie', combined).expect(200)).body.id,
    ).toBe(operatorId);
    await http.post('/auth/admin-sign-out').set('Cookie', combined).expect(204);
    await http.get('/auth/admin-session').set('Cookie', elevated.cookie).expect(401);
    expect((await http.get('/users/me').set('Cookie', cookies.athlete!).expect(200)).body.id).toBe(
      athlete.id,
    );
    await http.get('/users/me').set('Cookie', ordinary.cookie).expect(200);
  });

  it('rechecks the operator allowlist on existing Admin sessions and fails closed on invalid config', async () => {
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    try {
      await list(cookies.operator!).expect(200);
      for (const value of ['', operatorId + ',invalid']) {
        config.set('SUPERADMIN_USER_IDS', value);
        for (const route of [
          '/admin/users',
          '/v1/admin/users',
          '/admin/users/' + operatorId,
          '/v1/admin/users/' + operatorId,
        ]) {
          const denied = await request(app.getHttpServer())
            .get(route)
            .set('Cookie', cookies.operator!)
            .expect(403);
          expect(denied.body).toMatchObject({
            code: 'FORBIDDEN',
            message: 'Insufficient administrative permissions',
          });
          expect(denied.headers['cache-control']).toContain('no-store');
        }
        await request(app.getHttpServer())
          .get('/auth/admin-session')
          .set('Cookie', cookies.operator!)
          .expect(200);
      }
    } finally {
      config.set('SUPERADMIN_USER_IDS', previous);
    }
    await list(cookies.operator!).expect(200);
  });

  it('denies non-admin credentials and does not issue an elevated cookie', async () => {
    const athlete = await prisma.user.findFirstOrThrow({
      where: { email: { contains: 'admin-list-athlete-' + suffix } },
      select: { email: true },
    });
    for (const pair of [
      { email: athlete.email, password },
      { email: 'unknown@example.test', password },
      { email: athlete.email, password: 'invalid-password' },
    ]) {
      const result = await request(app.getHttpServer()).post('/v1/auth/admin-login').send(pair);
      expect(result.status).toBe(401);
      expect(result.headers['cache-control']).toContain('no-store');
      expect(JSON.stringify(result.body)).not.toContain(pair.email);
      expect(result.headers['set-cookie']).toBeUndefined();
    }
  });

  it('preserves the Admin cookie realm, Origin checks and no-store on v1 session verification', async () => {
    const http = request(app.getHttpServer());
    const path = '/v1/auth/admin-session';
    const legacy = await http
      .get('/auth/admin-session')
      .set('Cookie', cookies.operator!)
      .expect(200);
    const versioned = await http
      .get(path)
      .set('Cookie', cookies.operator!)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(versioned.body).toEqual(legacy.body);
    await http.get(path).expect('Cache-Control', 'no-store').expect(401);
    await http.get(path).set('Cookie', cookies.athlete!).expect(401);
    await http
      .get(path)
      .set('Cookie', cookies.operator!)
      .set('Origin', 'https://untrusted-admin-origin.invalid')
      .expect(403);
    await http.get('/v2/auth/admin-session').set('Cookie', cookies.operator!).expect(404);
    await http.post('/v2/auth/admin-sign-out').set('Cookie', cookies.operator!).expect(404);
  });

  it('refuses admin-purpose verification with only an operator bearer JWT', async () => {
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const issued = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email: operator.email, password });
    expect(issued.status).toBe(200);
    for (const path of ['/auth/admin-session', '/v1/auth/admin-session']) {
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', 'Bearer ' + issued.body.accessToken)
        .expect('Cache-Control', 'no-store')
        .expect(401);
    }
  });

  it('rejects valid operator bearer JWT on privileged reads but preserves ordinary API token access', async () => {
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const issued = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email: operator.email, password });
    expect(issued.status).toBe(200);
    const token = issued.body.accessToken as string;
    expect(token).toBeTruthy();

    const normal = await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', 'Bearer ' + token);
    expect(normal.status).toBe(200);
    expect(normal.body.id).toBe(operatorId);

    for (const path of [
      '/admin/users',
      '/admin/users/' + operatorId,
      '/v1/admin/users',
      '/v1/admin/users/' + operatorId,
    ]) {
      const denied = await request(app.getHttpServer())
        .get(path)
        .set('Authorization', 'Bearer ' + token);
      expect(denied.status).toBe(401);
      expect(denied.headers['cache-control']).toContain('no-store');
      expect(JSON.stringify(denied.body)).not.toContain(operator.email);
    }
  });

  it('binds privileged authorization to the cookie identity, not a conflicting bearer token', async () => {
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const athlete = await prisma.user.findFirstOrThrow({
      where: { email: { contains: 'admin-list-athlete-' + suffix } },
      select: { email: true },
    });
    async function issue(email: string) {
      const result = await request(app.getHttpServer())
        .post('/auth/token')
        .send({ email, password });
      expect(result.status).toBe(200);
      return result.body.accessToken as string;
    }
    const operatorJwt = await issue(operator.email);
    const athleteJwt = await issue(athlete.email);

    const cannotEscalate = await request(app.getHttpServer())
      .get('/admin/users')
      .set('Cookie', cookies.athlete!)
      .set('Authorization', 'Bearer ' + operatorJwt);
    expect(cannotEscalate.status).toBe(401);

    const cookieWins = await request(app.getHttpServer())
      .get('/admin/users')
      .set('Cookie', cookies.operator!)
      .set('Authorization', 'Bearer ' + athleteJwt);
    expect(cookieWins.status).toBe(200);
  });

  it('rejects a signed-out session even alongside an otherwise valid operator bearer token', async () => {
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const loggedIn = await request(app.getHttpServer())
      .post('/auth/admin-login')
      .send({ email: operator.email, password });
    expect(loggedIn.status).toBe(200);
    const raw = loggedIn.headers['set-cookie'];
    const headers = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const cookie = headers
      .map((value) => value.split(';', 1)[0] ?? '')
      .find((value) => value.startsWith('__Host-admin-sid='));
    expect(cookie).toBeTruthy();

    const issued = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email: operator.email, password });
    expect(issued.status).toBe(200);
    const signedOut = await request(app.getHttpServer())
      .post('/auth/admin-sign-out')
      .set('Cookie', cookie!);
    expect(signedOut.status).toBe(204);

    const denied = await request(app.getHttpServer())
      .get('/admin/users')
      .set('Cookie', cookie!)
      .set('Authorization', 'Bearer ' + issued.body.accessToken);
    expect(denied.status).toBe(401);
    expect(denied.headers['cache-control']).toContain('no-store');
  });

  it('returns a bounded, minimal privileged list with stable pagination and filters', async () => {
    const url = { search: `admin-list-`, limit: '2', page: '1' };
    const first = await list(cookies.operator!, url);
    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toContain('no-store');
    expect(first.body.meta).toMatchObject({
      total: 5,
      skip: 0,
      take: 2,
      totalPages: 3,
    });
    expect(first.body.data).toHaveLength(2);
    for (const record of first.body.data as Record<string, unknown>[]) {
      expect(Object.keys(record).sort()).toEqual(['createdAt', 'email', 'id', 'role', 'status']);
      expect(['ACTIVE', 'SUSPENDED']).toContain(record.status);
      expect(JSON.stringify(record)).not.toContain('passwordHash');
      expect(JSON.stringify(record)).not.toContain('deletedAt');
      expect(JSON.stringify(record)).not.toContain('preferredLocale');
      expect(JSON.stringify(record)).not.toContain('profile');
    }

    const second = await list(cookies.operator!, { ...url, page: '2' });
    expect(second.status).toBe(200);
    expect(second.body.data).toHaveLength(2);
    const ids1 = first.body.data.map((v: { id: string }) => v.id);
    const ids2 = second.body.data.map((v: { id: string }) => v.id);
    expect(new Set([...ids1, ...ids2]).size).toBe(4);

    const trainer = await list(cookies.operator!, {
      search: `admin-list-`,
      role: 'TRAINER',
      status: 'ACTIVE',
    });
    expect(trainer.status).toBe(200);
    expect(trainer.body.data).toHaveLength(1);
    expect(trainer.body.data[0].role).toBe('TRAINER');

    const future = await list(cookies.operator!, {
      createdFrom: '2099-01-01T00:00:00Z',
      search: `admin-list-`,
    });
    expect(future.status).toBe(200);
    expect(future.body.data).toHaveLength(0);
    expect(future.body.meta.total).toBe(0);
  });

  it('reads persisted suspended status via privileged list/detail without exposing credentials', async () => {
    const listResponse = await list(cookies.operator!, {
      search: 'admin-list-',
      status: 'SUSPENDED',
    });
    expect(listResponse.status).toBe(200);
    expect(listResponse.body.data).toHaveLength(1);
    const record = listResponse.body.data[0];
    expect(record.status).toBe('SUSPENDED');
    expect(record.email).toContain('admin-list-suspended-');
    expect(Object.keys(record).sort()).toEqual(['createdAt', 'email', 'id', 'role', 'status']);

    const detail = await request(app.getHttpServer())
      .get(`/admin/users/${record.id}`)
      .set('Cookie', cookies.operator!);
    expect(detail.status).toBe(200);
    expect(detail.body.status).toBe('SUSPENDED');
    expect(JSON.stringify(detail.body)).not.toContain('passwordHash');
    expect(JSON.stringify(detail.body)).not.toContain('deletedAt');
    expect(detail.headers['cache-control']).toContain('no-store');
  });

  it('rejects unknown parameters and invalid dates', async () => {
    const invalidQueries: Record<string, string>[] = [
      { limit: '51' },
      { status: 'UNKNOWN' },
      { page: '0' },
      { deletedAt: 'not-null' },
      { createdFrom: '2100-01-01T00:00:00Z', createdTo: '2020-01-01T00:00:00Z' },
    ];
    for (const query of invalidQueries) {
      const response = await list(cookies.operator!, query);
      expect(response.status).toBe(400);
    }
  });

  it('keeps a privileged account detail read minimal and rejects missing or deleted accounts', async () => {
    const target = await prisma.user.findFirstOrThrow({
      where: { email: { contains: `admin-list-trainer-${suffix}` } },
      select: { id: true },
    });
    const response = await request(app.getHttpServer())
      .get(`/admin/users/${target.id}`)
      .set('Cookie', cookies.operator!);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(Object.keys(response.body).sort()).toEqual([
      'createdAt',
      'email',
      'emailVerified',
      'id',
      'role',
      'status',
      'updatedAt',
    ]);
    expect(response.body).toMatchObject({
      id: target.id,
      role: 'TRAINER',
      status: 'ACTIVE',
      emailVerified: true,
    });
    for (const key of ['passwordHash', 'profile', 'preferredLocale', 'deletedAt', 'sessions']) {
      expect(response.body).not.toHaveProperty(key);
    }

    const absent = await request(app.getHttpServer())
      .get(`/admin/users/${randomUUID()}`)
      .set('Cookie', cookies.operator!);
    expect(absent.status).toBe(404);
    expect(absent.headers['cache-control']).toContain('no-store');

    const deleted = await prisma.user.findFirstOrThrow({
      where: { email: { contains: `admin-list-deleted-${suffix}` } },
      select: { id: true },
    });
    const deletedResponse = await request(app.getHttpServer())
      .get(`/admin/users/${deleted.id}`)
      .set('Cookie', cookies.operator!);
    expect(deletedResponse.status).toBe(404);

    const malformed = await request(app.getHttpServer())
      .get('/admin/users/not-a-uuid')
      .set('Cookie', cookies.operator!);
    expect(malformed.status).toBe(400);
  });

  it('rejects anonymous and non-operator detail requests before disclosing existence', async () => {
    const target = await prisma.user.findFirstOrThrow({
      where: { email: { contains: `admin-list-athlete-${suffix}` } },
      select: { id: true },
    });

    const anonymous = await request(app.getHttpServer()).get(`/admin/users/${target.id}`);
    expect(anonymous.status).toBe(401);
    for (const key of ['plain-admin', 'athlete', 'trainer']) {
      for (const id of [target.id, randomUUID()]) {
        const denied = await request(app.getHttpServer())
          .get(`/admin/users/${id}`)
          .set('Cookie', cookies[key]!);
        expect(denied.status).toBe(key === 'plain-admin' ? 403 : 401);
        expect(JSON.stringify(denied.body)).not.toContain(`admin-list-athlete-${suffix}`);
        expect(denied.headers['cache-control']).toContain('no-store');
      }
    }
  });

  it.each(['suspend', 'demote', 'delete'] as const)(
    'denies stale authenticated operator after %s before directory queries',
    async (change) => {
      const repo = app.get(UsersRepository);
      const target = await prisma.user.findFirstOrThrow({
        where: { email: { contains: `admin-list-athlete-${suffix}` } },
        select: { id: true, email: true },
      });
      const data =
        change === 'suspend'
          ? { status: 'SUSPENDED' as const }
          : change === 'demote'
            ? { role: 'ATHLETE' as const }
            : { deletedAt: new Date() };
      const originalList = repo.listForAdmin.bind(repo);
      const originalDetail = repo.findForAdminDetails.bind(repo);
      const reset = () =>
        prisma.user.update({
          where: { id: operatorId },
          data: { status: 'ACTIVE', role: 'ADMIN', deletedAt: null },
        });
      const revoke = () => prisma.user.update({ where: { id: operatorId }, data });
      const listSpy = vi.spyOn(repo, 'listForAdmin').mockImplementationOnce(async (...args) => {
        await revoke();
        return originalList(...args);
      });
      try {
        const denied = await list(cookies.operator!, { search: target.email });
        expect(denied.status).toBe(403);
        expect(listSpy).toHaveBeenCalledOnce();
        expect(denied.body).not.toHaveProperty('data');
        expect(denied.body).not.toHaveProperty('meta');
      } finally {
        listSpy.mockRestore();
        await reset();
      }
      const detailSpy = vi
        .spyOn(repo, 'findForAdminDetails')
        .mockImplementationOnce(async (...args) => {
          await revoke();
          return originalDetail(...args);
        });
      try {
        const denied = await request(app.getHttpServer())
          .get(`/admin/users/${target.id}`)
          .set('Cookie', cookies.operator!);
        expect(denied.status).toBe(403);
        expect(detailSpy).toHaveBeenCalledOnce();
        expect(JSON.stringify(denied.body)).not.toContain(target.email);
      } finally {
        detailSpy.mockRestore();
        await reset();
      }
    },
  );

  it.each(['list', 'detail'] as const)(
    'serializes directory %s against an uncommitted operator suspension',
    async (operation) => {
      const service = app.get(AdminUsersReadService);
      const actor = { id: operatorId, role: 'ADMIN' as const };
      let pending: Promise<unknown> | undefined;
      try {
        await prisma.$transaction(
          async (tx) => {
            const [holder] = await tx.$queryRaw<
              Array<{ pid: number }>
            >`SELECT pg_backend_pid() AS pid`;
            await tx.user.update({ where: { id: operatorId }, data: { status: 'SUSPENDED' } });
            const attempt =
              operation === 'list'
                ? service.listForAdmin({ page: 1, limit: 20 }, actor)
                : service.findForAdminDetails(operatorId, actor);
            pending = attempt.then(
              (value) => value,
              (error: unknown) => error,
            );
            let blocked = false;
            for (let i = 0; i < 100; i++) {
              // Observe from a separate autocommit connection to avoid a cached
              // pg_stat_activity snapshot in the lock-holding transaction.
              const rows = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
              SELECT EXISTS (
                SELECT 1 FROM pg_stat_activity AS activity
                WHERE activity.query LIKE '%FOR SHARE%'
                  AND ${holder!.pid} = ANY(pg_blocking_pids(activity.pid))
              ) AS blocked
            `;
              if (rows[0]?.blocked) {
                blocked = true;
                break;
              }
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
            expect(blocked).toBe(true);
          },
          { timeout: 10_000 },
        );
        await expect(pending).resolves.toBeInstanceOf(ForbiddenException);
      } finally {
        await pending;
        await prisma.user.update({ where: { id: operatorId }, data: { status: 'ACTIVE' } });
      }
    },
  );

  it('denies existing Admin cookies across privileged read surfaces after persisted role revocation', async () => {
    const target = await prisma.user.findFirstOrThrow({
      where: { email: { contains: `admin-list-athlete-${suffix}` } },
      select: { id: true, email: true },
    });
    const paths = [
      '/admin/users',
      `/admin/users/${target.id}`,
      '/admin/dashboard/metrics',
      '/admin/trainer-applications',
      '/admin/notifications',
      '/admin/notifications/unread-count',
    ].flatMap((path) => [path, `/v1${path}`]);

    for (const path of paths) {
      await request(app.getHttpServer()).get(path).set('Cookie', cookies.operator!).expect(200);
    }

    await prisma.user.update({ where: { id: operatorId }, data: { role: 'ATHLETE' } });
    try {
      for (const path of paths) {
        const denied = await request(app.getHttpServer())
          .get(path)
          .set('Cookie', cookies.operator!)
          .expect(403);
        expect(denied.body).toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
        expect(denied.body).not.toHaveProperty('data');
        expect(denied.body).not.toHaveProperty('count');
        expect(denied.body).not.toHaveProperty('registrations');
        expect(JSON.stringify(denied.body)).not.toContain(target.email);
      }
      await request(app.getHttpServer())
        .get('/users/me')
        .set('Cookie', cookies.athlete!)
        .expect(200);
    } finally {
      await prisma.user.update({ where: { id: operatorId }, data: { role: 'ADMIN' } });
    }

    // The legacy password-only cookie is not itself revoked by this direct
    // role fixture; restore the role only to keep the shared test setup intact.
    for (const path of paths) {
      await request(app.getHttpServer()).get(path).set('Cookie', cookies.operator!).expect(200);
    }
  });

  it('requires a live admin-purpose cookie to revoke admin sessions, never JWT or regular login', async () => {
    const regular = await loginOperator('/auth/login');
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const issued = await request(app.getHttpServer())
      .post('/auth/token')
      .send({ email: operator.email, password });
    expect(issued.status).toBe(200);

    for (const path of ['/auth/admin-sessions/revoke-all', '/v1/auth/admin-sessions/revoke-all']) {
      const revoke = () =>
        request(app.getHttpServer()).post(path).expect('Cache-Control', 'no-store');
      await revoke().expect(401);
      await revoke()
        .set('Authorization', 'Bearer ' + issued.body.accessToken)
        .expect(401);
      await revoke().set('Cookie', regular.cookie).expect(401);
      await revoke().set('Cookie', cookies.athlete!).expect(401);

      const crossOrigin = await revoke()
        .set('Cookie', cookies.operator!)
        .set('Origin', 'https://attacker.invalid');
      expect([401, 403]).toContain(crossOrigin.status);
    }
    expect(
      (
        await request(app.getHttpServer())
          .get('/auth/admin-session')
          .set('Cookie', cookies.operator!)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .get('/users/me')
          .set('Authorization', 'Bearer ' + issued.body.accessToken)
      ).status,
    ).toBe(200);
  });

  it('keeps independent Admin and ordinary cookie sessions alive in one browser and signs out only Admin', async () => {
    const ordinary = await loginOperator('/auth/login');
    const operator = await prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true },
    });
    const elevated = await request(app.getHttpServer())
      .post('/auth/admin-login')
      .set('Cookie', ordinary.cookie)
      .send({ email: operator.email, password });
    expect(elevated.status).toBe(200);
    const raw = elevated.headers['set-cookie'];
    const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const elevatedCookie = items
      .map((c) => c.split(';', 1)[0] ?? '')
      .find((c) => c.startsWith('__Host-admin-sid='))!;
    expect(elevatedCookie).toBeTruthy();
    expect(items.some((item) => item.startsWith('__Host-sid='))).toBe(false);

    // The privileged cookie must not authenticate an ordinary API route.
    expect(
      (await request(app.getHttpServer()).get('/users/me').set('Cookie', elevatedCookie)).status,
    ).toBe(401);
    expect(
      (await request(app.getHttpServer()).get('/auth/admin-session').set('Cookie', ordinary.cookie))
        .status,
    ).toBe(401);
    // Both cookies may be sent together: each route chooses its own realm.
    const combined = ordinary.cookie + '; ' + elevatedCookie;
    expect(
      (await request(app.getHttpServer()).get('/users/me').set('Cookie', combined)).status,
    ).toBe(200);
    expect(
      (await request(app.getHttpServer()).get('/auth/admin-session').set('Cookie', combined))
        .status,
    ).toBe(200);
    expect((await list(combined)).status).toBe(200);

    const adminLogout = await request(app.getHttpServer())
      .post('/auth/admin-sign-out')
      .set('Cookie', combined);
    expect(adminLogout.status).toBe(204);
    const clears = adminLogout.headers['set-cookie'];
    const cleared = Array.isArray(clears) ? clears : clears ? [clears] : [];
    expect(
      cleared.some((item) => item.startsWith('__Host-admin-sid=;') && item.includes('Max-Age=0')),
    ).toBe(true);
    expect(cleared.some((item) => item.startsWith('__Host-sid='))).toBe(false);
    expect(
      (await request(app.getHttpServer()).get('/auth/admin-session').set('Cookie', elevatedCookie))
        .status,
    ).toBe(401);
    expect(
      (await request(app.getHttpServer()).get('/users/me').set('Cookie', ordinary.cookie)).status,
    ).toBe(200);
  });

  it('denies pending-MFA Admin cookies and lets a pending challenge sign out without touching normal auth', async () => {
    const admin = await loginOperator('/auth/admin-login');
    const regular = await loginOperator('/auth/login');
    await prisma.session.update({ where: { id: admin.id }, data: { mfa: 'pending' } });
    expect(
      (await request(app.getHttpServer()).get('/auth/admin-session').set('Cookie', admin.cookie))
        .status,
    ).toBe(401);
    await request(app.getHttpServer())
      .post('/v1/auth/admin-sign-out')
      .set('Cookie', admin.cookie)
      .set('Origin', 'https://untrusted-admin-origin.invalid')
      .expect('Cache-Control', 'no-store')
      .expect(403);
    expect(await prisma.session.findUnique({ where: { id: admin.id } })).not.toBeNull();
    const end = await request(app.getHttpServer())
      .post('/v1/auth/admin-sign-out')
      .set('Cookie', admin.cookie);
    expect(end.status).toBe(204);
    expect(await prisma.session.findUnique({ where: { id: admin.id } })).toBeNull();
    expect(
      (await request(app.getHttpServer()).get('/users/me').set('Cookie', regular.cookie)).status,
    ).toBe(200);
  });

  it('fails closed on an unrecognized stored Admin MFA state without affecting regular auth', async () => {
    const admin = await loginOperator('/auth/admin-login');
    const regular = await loginOperator('/auth/login');
    await prisma.session.update({ where: { id: admin.id }, data: { mfa: 'unexpected' } });
    expect(
      (await request(app.getHttpServer()).get('/auth/admin-session').set('Cookie', admin.cookie))
        .status,
    ).toBe(401);
    expect((await list(admin.cookie)).status).toBe(401);
    expect(
      (await request(app.getHttpServer()).get('/users/me').set('Cookie', regular.cookie)).status,
    ).toBe(200);
  });

  it('revokes only caller admin sessions across devices, clears cookie and preserves all ordinary sessions', async () => {
    const actor = await seedAccount('revoke-actor', 'ADMIN');
    const first = cookies['revoke-actor']!;
    const auth = (path: '/auth/login' | '/auth/admin-login' | '/v1/auth/admin-login') =>
      request(app.getHttpServer()).post(path).send({ email: actor.email, password });
    const secondResponse = await auth('/v1/auth/admin-login');
    const thirdResponse = await auth('/auth/admin-login');
    const regularResponse = await auth('/auth/login');

    const extractCookie = (
      result: typeof secondResponse,
      name: '__Host-admin-sid' | '__Host-sid',
    ) => {
      const raw = result.headers['set-cookie'];
      const all = Array.isArray(raw) ? raw : raw ? [raw] : [];
      return all
        .map((item) => item.split(';', 1)[0] ?? '')
        .find((item) => item.startsWith(name + '='))!;
    };
    expect(secondResponse.status).toBe(200);
    expect(thirdResponse.status).toBe(200);
    expect(regularResponse.status).toBe(200);

    const second = extractCookie(secondResponse, '__Host-admin-sid');
    const third = extractCookie(thirdResponse, '__Host-admin-sid');
    const regular = extractCookie(regularResponse, '__Host-sid');
    const adminCount = await prisma.session.count({
      where: { userId: actor.id, metadata: { path: ['purpose'], equals: 'admin' } },
    });
    expect(adminCount).toBe(3);
    const revoked = await request(app.getHttpServer())
      .post('/v1/auth/admin-sessions/revoke-all')
      .set('Cookie', second);
    expect(revoked.status).toBe(204);
    expect(revoked.headers['cache-control']).toContain('no-store');
    const setCookie = revoked.headers['set-cookie'];
    const cleared = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
    expect(
      cleared.some((item) => item.startsWith('__Host-admin-sid=;') && item.includes('Max-Age=0')),
    ).toBe(true);

    for (const cookie of [first, second, third]) {
      expect(
        (await request(app.getHttpServer()).get('/auth/admin-session').set('Cookie', cookie))
          .status,
      ).toBe(401);
      expect(
        (
          await request(app.getHttpServer())
            .post('/auth/admin-sessions/revoke-all')
            .set('Cookie', cookie)
        ).status,
      ).toBe(401);
    }
    expect(
      await prisma.session.count({
        where: { userId: actor.id, metadata: { path: ['purpose'], equals: 'admin' } },
      }),
    ).toBe(0);
    expect(
      (await request(app.getHttpServer()).get('/users/me').set('Cookie', regular)).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .get('/auth/admin-session')
          .set('Cookie', cookies.operator!)
      ).status,
    ).toBe(200);
    expect(
      (await request(app.getHttpServer()).get('/users/me').set('Cookie', cookies.athlete!)).status,
    ).toBe(200);
  });

  it('requires real browser TOTP proof for confirmed legacy Admin factors', async () => {
    const owner = await seedAccount('browser-totp', 'ADMIN');
    const legacyId = createHash('sha256')
      .update(cookies['browser-totp']!.split('=', 2)[1]!)
      .digest('base64url');
    const config = app.get(ConfigService);
    const previous = config.get('MFA_ENCRYPTION_KEYS');
    const origin = new URL(config.get('ADMIN_APP_URL') ?? config.getOrThrow('APP_URL')).origin;
    config.set(
      'MFA_ENCRYPTION_KEYS',
      createHash('sha256').update('browser totp fixture').digest('base64url'),
    );
    try {
      const enrollment = app.get(AdminMfaEnrollmentService);
      const principal = { userId: owner.id, sessionId: legacyId };
      const staged = await enrollment.begin(principal, password);
      expect(
        await confirmPreviousTotpStep(staged.secret, (code) => enrollment.confirm(principal, code)),
      ).toBeTruthy();
      const http = request(app.getHttpServer());
      const login = (path: string) =>
        http.post(path).set('Origin', origin).send({ email: owner.email, password });
      const first = await login('/auth/admin-login').expect(200, { mfaRequired: true });
      const firstCookie = first.get('Set-Cookie')![0]!.split(';', 1)[0]!;
      const second = await http
        .post('/v1/auth/admin-login')
        .set('Origin', origin)
        .set('Cookie', firstCookie)
        .send({ email: owner.email, password })
        .expect(200, { mfaRequired: true });
      const cookie = second.get('Set-Cookie')![0]!.split(';', 1)[0]!;
      expect(cookie).not.toBe(firstCookie);
      const sessionId = createHash('sha256').update(cookie.split('=', 2)[1]!).digest('base64url');
      expect(await prisma.session.findUnique({ where: { id: sessionId } })).toMatchObject({
        mfa: 'pending',
        metadata: { purpose: 'admin', adminMfaFlow: 'challenge-v1' },
      });
      expect(
        await prisma.session.findUnique({
          where: {
            id: createHash('sha256').update(firstCookie.split('=', 2)[1]!).digest('base64url'),
          },
        }),
      ).toBeNull();
      const proof = (value: string) =>
        http.post('/v1/auth/admin-mfa/totp').set('Origin', origin).set('Cookie', value);
      const session = (value: string) => http.get('/v1/auth/admin-session').set('Cookie', value);
      await session(cookie).expect(401);
      await session(cookies.athlete!).expect(401);
      await http
        .post('/v1/auth/admin-mfa/totp')
        .set('Cookie', cookie)
        .send({ code: codeAt(staged.secret) })
        .expect(403);
      await http
        .post('/v1/auth/admin-mfa/totp')
        .set('Origin', 'https://untrusted.invalid')
        .set('Cookie', cookie)
        .send({ code: codeAt(staged.secret) })
        .expect(403);
      await proof(cookies.athlete!)
        .send({ code: codeAt(staged.secret) })
        .expect(401);
      await proof(cookie + '; ' + cookie)
        .send({ code: codeAt(staged.secret) })
        .expect(401);
      await proof(firstCookie)
        .send({ code: codeAt(staged.secret) })
        .expect(401);
      await proof(cookie).send({ recoveryCode: 'ABCDE-FGHIJ' }).expect(400);
      const code = codeAt(staged.secret);
      const result = await proof(cookie).send({ code }).expect(200, { mfaRequired: false });
      const verified = result.get('Set-Cookie')![0]!.split(';', 1)[0]!;
      expect(verified).not.toBe(cookie);
      expect(result.get('Cache-Control')).toContain('no-store');
      expect(result.get('Set-Cookie')![0]).toMatch(/HttpOnly/i);
      await session(cookie).expect(401);
      await proof(cookie).send({ code }).expect(401);
      await session(verified).expect(200);
      await http
        .get('/users/me')
        .set('Cookie', verified.replace('__Host-admin-sid=', '__Host-sid='))
        .expect(401);
      await http.get('/users/me').set('Cookie', cookies.athlete!).expect(200);
      await http
        .post('/v1/auth/admin-sign-out')
        .set('Origin', origin)
        .set('Cookie', verified)
        .expect(204);
      await session(verified).expect(401);
    } finally {
      config.set('MFA_ENCRYPTION_KEYS', previous);
    }
  });

  it('denies recovery grants on Admin routes and revokes them on logout', async () => {
    const owner = await seedAccount('mfa-boundary', 'ADMIN');
    const legacy = cookies['mfa-boundary']!;
    const legacyId = createHash('sha256').update(legacy.split('=', 2)[1]!).digest('base64url');
    const config = app.get(ConfigService);
    const previous = config.get('MFA_ENCRYPTION_KEYS');
    const keyring = createHash('sha256').update('admin boundary test key').digest('base64url');
    config.set('MFA_ENCRYPTION_KEYS', keyring);
    try {
      // Use the library to create a real factor and recovery batch, without
      // exposing enrollment or challenge endpoints to the browser.
      const enrollment = app.get(AdminMfaEnrollmentService);
      const staged = await enrollment.begin({ userId: owner.id, sessionId: legacyId }, password);
      const store = app.get(MfaService);
      // Global MFA stays disabled; the challenge uses the isolated store.
      expect(await store.isEnrolled(owner.id)).toBe(false);
      const isolated = new AuthenticationStorage();
      isolated.registerSource({ mfa: app.get(PrismaMfaStore) });
      const encryption = createMfaEncryptionOptions(keyring, config.getOrThrow('JWT_SECRET'));
      const mfa = new MfaService(isolated, { mfa: { encryption } });
      const codes = await mfa.generateRecoveryCodes(owner.id);
      await prisma.mfaAuthenticator.update({
        where: { userId: owner.id },
        data: { confirmed: true },
      });
      await prisma.session.update({ where: { id: legacyId }, data: { mfa: 'verified' } });
      const probe = (cookie: string) =>
        request(app.getHttpServer()).get('/auth/admin-session').set('Cookie', cookie);
      expect((await probe(legacy)).status).toBe(401);

      const challenge = app.get(AdminMfaChallengeService);
      const normalPending = (await challenge.begin(owner.id, password))!;
      const normal = await challenge.complete(normalPending.token, { code: codeAt(staged.secret) });
      expect(normal?.session.metadata?.adminMfaMethod).toBe('totp');
      const normalCookie = normal!.cookie.split(';', 1)[0]!;
      expect((await probe(normalCookie)).status).toBe(200);
      const priorOperators = config.get('SUPERADMIN_USER_IDS');
      try {
        config.set('SUPERADMIN_USER_IDS', operatorId + ',' + owner.id);
        for (const route of [
          '/admin/users',
          '/v1/admin/users',
          '/admin/users/' + owner.id,
          '/v1/admin/users/' + owner.id,
        ]) {
          await request(app.getHttpServer()).get(route).set('Cookie', normalCookie).expect(200);
        }
      } finally {
        config.set('SUPERADMIN_USER_IDS', priorOperators);
      }
      const pending = (await challenge.begin(owner.id, password))!;
      const pendingCookie = pending.cookie.split(';', 1)[0]!;
      expect((await probe(pendingCookie)).status).toBe(401);
      const helper = app.get(AdminCookieAuthService);
      const verified = await helper.completeMfa(
        { headers: { cookie: pendingCookie }, method: 'POST' },
        { append: () => undefined } as never,
        { recoveryCode: codes[0]! },
      );
      expect(verified?.session.mfa).toBe('verified');
      const cookie = verified!.cookie.split(';', 1)[0]!;
      expect((await probe(cookie)).status).toBe(401);
      expect((await probe(normalCookie)).status).toBe(401);
      expect((await list(cookie)).status).toBe(401);
      expect(
        (
          await request(app.getHttpServer())
            .post('/auth/admin-sessions/revoke-all')
            .set('Cookie', cookie)
        ).status,
      ).toBe(401);
      expect((await probe(pendingCookie)).status).toBe(401);
      const ordinary = cookie.replace('__Host-admin-sid=', '__Host-sid=');
      const profile = await request(app.getHttpServer()).get('/users/me').set('Cookie', ordinary);
      expect(profile.status).toBe(401);
      const ended = await request(app.getHttpServer())
        .post('/auth/admin-sign-out')
        .set('Cookie', cookie);
      expect(ended.status).toBe(204);
      expect((await probe(cookie)).status).toBe(401);
    } finally {
      config.set('MFA_ENCRYPTION_KEYS', previous);
    }
  });
});
