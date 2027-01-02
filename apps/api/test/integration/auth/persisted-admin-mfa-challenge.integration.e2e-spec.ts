import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import {
  Controller,
  Module,
  StandardSchemaValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AdminStaffRole } from '#prisma/client';

import { ADMIN_SESSION_IDLE_TTL_MS } from '../../../src/common/auth/admin-session-lifetime.policy.js';
import type { AppConfigService } from '../../../src/common/config/app-config.types.js';
import type { AdminPermission } from '../../../src/common/rbac/admin-permissions.js';
import { enableUriVersioning } from '../../../src/common/http/uri-versioning.js';
import {
  ADMIN_MEMBERSHIP_READER,
  AdminMembershipMutationService,
  UsersAuthFacade,
  type AdminMembershipReader,
} from '../../../src/core/accounts/public-api.js';
import { AdminAccountStatusService } from '../../../src/core/accounts/services/admin-account-status.service.js';
import { AuthenticationModule } from '../../../src/core/authentication/authentication.module.js';
import { AdminMfaEnrollmentService } from '../../../src/core/authentication/services/admin-mfa-enrollment.service.js';
import { AuthAccountThrottleService } from '../../../src/core/authentication/services/auth-account-throttle.service.js';
import { PersistedAdminBrowserStepUpService } from '../../../src/core/authentication/services/persisted-admin-browser-step-up.service.js';
import { PersistedAdminCookieAuthService } from '../../../src/core/authentication/services/persisted-admin-cookie-auth.service.js';
import { PersistedAdminMembershipStepUpService } from '../../../src/interfaces/admin/accounts/admin-membership-step-up.service.js';
import { PersistedAdminMfaChallengeService } from '../../../src/core/authentication/services/persisted-admin-mfa-challenge.service.js';
import { PersistedAdminSessionAuthorityService } from '../../../src/core/authentication/services/persisted-admin-session-authority.service.js';
import { PersistedAdminStepUpService } from '../../../src/core/authentication/services/persisted-admin-step-up.service.js';
import { PrismaMfaStore } from '../../../src/core/authentication/stores/prisma-mfa.store.js';
import { PrismaSessionStore } from '../../../src/core/authentication/stores/prisma-session.store.js';
import { PrismaTokenStore } from '../../../src/core/authentication/stores/prisma-token.store.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { AdminAuthenticationApiModule } from '../../../src/interfaces/admin/authentication/admin-authentication-api.module.js';
import { AdminBrowserActivityEndpoint } from '../../../src/interfaces/admin/authentication/admin-browser-activity.endpoint.js';
import { AdminBrowserRevokeAllEndpoint } from '../../../src/interfaces/admin/authentication/admin-browser-revoke-all.endpoint.js';
import { AdminBrowserSessionReadEndpoint } from '../../../src/interfaces/admin/authentication/admin-browser-session-read.endpoint.js';
import {
  ADMIN_BROWSER_SIGN_IN,
  type AdminBrowserSignIn,
} from '../../../src/interfaces/admin/authentication/admin-browser-sign-in.provider.js';
import {
  ADMIN_BROWSER_SIGN_OUT,
  type AdminBrowserSignOut,
} from '../../../src/interfaces/admin/authentication/admin-browser-sign-out.provider.js';
import { AdminMfaController } from '../../../src/interfaces/admin/authentication/controllers/admin-mfa.controller.js';
import {
  ADMIN_BROWSER_TOTP,
  type AdminBrowserTotp,
} from '../../../src/interfaces/admin/authentication/admin-browser-totp.provider.js';
import { AdminAuthController } from '../../../src/interfaces/admin/authentication/controllers/admin-auth.controller.js';
import { AdminSignOutController } from '../../../src/interfaces/admin/authentication/controllers/admin-sign-out.controller.js';
import { launchAdminChromium } from '../../utility/admin-chromium.js';
import { startAdminNextProxy } from '../../utility/admin-next-proxy.js';
import { createLoopbackTlsIdentity } from '../../utility/loopback-tls.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { codeAt, confirmPreviousTotpStep } from '../../utility/totp-code.js';

const domain = `membership-mfa-${randomUUID()}.test`;
const password = 'Test-only membership MFA password';
const keyring = createHash('sha256').update('membership MFA integration key').digest('base64url');

function differentTotpCode(secret: string) {
  const step = Math.floor(Date.now() / 30_000);
  const nearbyCodes = [-2, -1, 0, 1, 2].map((offset) => codeAt(secret, step + offset));
  return ['000000', '000001', '000002', '000003', '000004', '000005'].find(
    (candidate) => !nearbyCodes.includes(candidate),
  )!;
}

describe('Persisted Admin MFA challenge (internal PostgreSQL)', () => {
  let app: INestApplication;
  let legacyApp: INestApplication;
  let prisma: PrismaService;
  let service: PersistedAdminMfaChallengeService;
  let browser: PersistedAdminCookieAuthService;
  let stepUp: PersistedAdminStepUpService;
  let adminOrigin: string;
  let legacyOrigin: string;
  let certificate: Buffer;
  let grantorId: string;
  let hash: string;

  async function account() {
    const id = randomUUID();
    await prisma.user.create({
      data: { id, email: `${id}@${domain}`, passwordHash: hash, role: 'ADMIN' },
    });
    return id;
  }

  async function enrolled(role: AdminStaffRole = 'SUPER_ADMIN') {
    const userId = await account();
    const membership = await prisma.adminMembership.create({
      data: {
        userId,
        role,
        status: 'ACTIVE',
        origin: 'EXPLICIT_ASSIGNMENT',
        grantedAt: new Date(),
        grantedById: grantorId,
      },
    });
    const sessionId = randomUUID();
    const now = new Date();
    await prisma.session.create({
      data: {
        id: sessionId,
        userId,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: new Date(now.getTime() + 3_600_000),
        metadata: { purpose: 'admin' },
      },
    });
    const enrollment = app.get(AdminMfaEnrollmentService);
    const principal = { userId, sessionId };
    const result = await enrollment.begin(principal, password);
    const confirmed = await confirmPreviousTotpStep(result.secret, (code) =>
      enrollment.confirm(principal, code),
    );
    if (!confirmed) throw new Error('Test enrollment failed');
    return { userId, secret: result.secret, membership };
  }

  function successCount(userId: string) {
    return prisma.mfaLifecycleAudit.count({
      where: { userId, action: 'ADMIN_TOTP_CHALLENGE_VERIFIED' },
    });
  }

  function httpsRequests() {
    const http = request(adminOrigin);
    return {
      get: (path: string) => http.get(path).ca(certificate),
      head: (path: string) => http.head(path).ca(certificate),
      post: (path: string) => http.post(path).ca(certificate),
    };
  }

  function selectAdminOrigin(origin: string) {
    const config = app.get<AppConfigService>(ConfigService);
    const originalAdminUrl = process.env.ADMIN_APP_URL;
    // Standard AppModule checks in this file keep the original configured Origin.
    try {
      config.set('ADMIN_APP_URL', origin);
    } finally {
      if (originalAdminUrl === undefined) delete process.env.ADMIN_APP_URL;
      else process.env.ADMIN_APP_URL = originalAdminUrl;
    }
    browser = new PersistedAdminCookieAuthService(
      config,
      service,
      app.get(PersistedAdminSessionAuthorityService),
      app.get(PrismaSessionStore),
      app.get(UsersAuthFacade),
    );
  }

  beforeAll(async () => {
    useTestDatabase();
    const { AppModule } = await import('../../../src/app.module.js');
    const signIn: AdminBrowserSignIn = {
      signIn: (body, req, res) => browser.signIn(body, req, res),
    };
    const signOut: AdminBrowserSignOut = (req, res) => browser.signOut(req, res);
    @Controller('auth')
    class PersistedAdminActivityTestController extends AdminBrowserActivityEndpoint {
      constructor() {
        super((req) => prisma.$transaction((tx) => browser.recordActivity(tx, req)));
      }
    }
    const totp: AdminBrowserTotp = (code, req, res) => browser.complete(code, req, res);
    @Controller('auth')
    class PersistedAdminSessionReadTestController extends AdminBrowserSessionReadEndpoint {
      constructor() {
        super((req) =>
          prisma.$transaction((tx) =>
            browser.resolveReadPrincipal(tx, req, ['admin.console.read']),
          ),
        );
      }
    }
    @Controller('auth')
    class PersistedAdminRevocationTestController extends AdminBrowserRevokeAllEndpoint {
      constructor() {
        super((req, res) => browser.revokeAll(req, res));
      }
    }
    @Module({
      imports: [AuthenticationModule],
      controllers: [
        AdminAuthController,
        AdminSignOutController,
        PersistedAdminActivityTestController,
        AdminMfaController,
        PersistedAdminSessionReadTestController,
        PersistedAdminRevocationTestController,
      ],
      providers: [
        { provide: ADMIN_BROWSER_SIGN_IN, useValue: signIn },
        { provide: ADMIN_BROWSER_SIGN_OUT, useValue: signOut },
        { provide: ADMIN_BROWSER_TOTP, useValue: totp },
      ],
    })
    class PersistedAdminAuthenticationTestModule {}

    const legacyModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    legacyApp = legacyModule.createNestApplication();
    enableUriVersioning(legacyApp);
    await legacyApp.init();
    const legacyConfig = legacyApp.get<AppConfigService>(ConfigService);
    legacyOrigin = new URL(legacyConfig.get('ADMIN_APP_URL') ?? legacyConfig.getOrThrow('APP_URL'))
      .origin;

    const module = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(AdminAuthenticationApiModule)
      .useModule(PersistedAdminAuthenticationTestModule)
      .compile();
    const httpsOptions = createLoopbackTlsIdentity();
    certificate = httpsOptions.cert;
    const browserApp = module.createNestApplication<NestExpressApplication>({ httpsOptions });
    browserApp.set('trust proxy', 'loopback');
    browserApp.useGlobalPipes(new StandardSchemaValidationPipe());
    app = browserApp;
    enableUriVersioning(app);
    await browserApp.listen(0, '127.0.0.1');
    adminOrigin = new URL(await browserApp.getUrl()).origin;
    prisma = app.get(PrismaService);
    const config = app.get<AppConfigService>(ConfigService);
    config.set('MFA_ENCRYPTION_KEYS', keyring);
    const passwords = app.get(PasswordHasher);
    hash = await passwords.hash(password);
    grantorId = await account();
    service = new PersistedAdminMfaChallengeService(
      prisma,
      app.get<AdminMembershipReader>(ADMIN_MEMBERSHIP_READER),
      app.get(PrismaMfaStore),
      passwords,
      app.get(AuthAccountThrottleService),
      config,
    );
    stepUp = new PersistedAdminStepUpService(
      config,
      prisma,
      passwords,
      app.get(PersistedAdminSessionAuthorityService),
      app.get(PrismaMfaStore),
      app.get(AuthAccountThrottleService),
    );
    selectAdminOrigin(adminOrigin);
  }, 30_000);

  afterAll(async () => {
    try {
      if (prisma) {
        const users = await prisma.user.findMany({
          where: { email: { endsWith: `@${domain}` } },
          select: { id: true },
        });
        const ids = users.map((user) => user.id);
        await prisma.outboxEvent.deleteMany({ where: { actorUserId: { in: ids } } });
        await prisma.mfaLifecycleAudit.deleteMany({ where: { userId: { in: ids } } });
        await prisma.adminMembership.deleteMany({ where: { userId: { in: ids } } });
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      await Promise.all([app?.close(), legacyApp?.close()]);
    }
  }, 20_000);

  it('accepts HTTPS only with explicit trust for the test certificate', async () => {
    expect(new URL(adminOrigin).protocol).toBe('https:');
    await expect(request(adminOrigin).get('/health/live')).rejects.toMatchObject({
      code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });
    await httpsRequests().get('/health/live').expect(200);
  });

  it('opens an exact Admin MFA challenge through the existing login route and its v1 alias', async () => {
    const owner = await enrolled();
    const unenrolled = await account();
    const email = `${owner.userId}@${domain}`.toUpperCase();
    const http = httpsRequests();
    const login = (path: string, tracker: string) =>
      http.post(path).set('X-Forwarded-For', tracker).expect('Cache-Control', 'no-store');
    const legacyPath = '/auth/admin-login';
    const versionedPath = '/v1/auth/admin-login';
    const expectNoCookie = (response: request.Response) =>
      expect(response.headers['set-cookie']).toBeUndefined();

    await login(legacyPath, '192.0.2.10')
      .send({ email, password })
      .expect(403)
      .expect(expectNoCookie);
    await login(versionedPath, '192.0.2.10')
      .set('Origin', 'https://untrusted.example.invalid')
      .send({ email, password })
      .expect(403)
      .expect(expectNoCookie);
    await login(versionedPath, '192.0.2.10')
      .set('Origin', adminOrigin)
      .send({ email, password, userId: owner.userId })
      .expect(400)
      .expect(expectNoCookie);

    for (const body of [
      { email: `unknown@${domain}`, password },
      { email: `${unenrolled}@${domain}`, password },
      { email, password: 'incorrect-password' },
    ]) {
      await login(versionedPath, '192.0.2.11')
        .set('Origin', adminOrigin)
        .send(body)
        .expect(401)
        .expect(expectNoCookie)
        .expect(({ body: error }) => expect(error.message).toBe('Invalid credentials'));
    }
    await login(legacyPath, '192.0.2.11')
      .set('Origin', adminOrigin)
      .send({ email, password })
      .expect(429)
      .expect(expectNoCookie);
    expect(
      await prisma.session.count({
        where: {
          userId: { in: [owner.userId, unenrolled] },
          metadata: { path: ['adminMfaFlow'], equals: 'membership-v2' },
        },
      }),
    ).toBe(0);

    for (const path of [legacyPath, versionedPath]) {
      const result = await login(path, '192.0.2.12')
        .set('Origin', adminOrigin)
        .send({ email, password })
        .expect(200, { mfaRequired: true });
      const cookies = result.headers['set-cookie'] as unknown as string[];
      expect(cookies).toHaveLength(1);
      expect(cookies[0]).toMatch(
        /^__Host-admin-sid=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; Secure; HttpOnly; SameSite=Strict$/,
      );
      const [cookie] = cookies[0].split(';');
      const token = cookie.slice('__Host-admin-sid='.length);
      const id = createHash('sha256').update(token).digest('base64url');
      expect(await prisma.session.findUnique({ where: { id } })).toMatchObject({
        userId: owner.userId,
        mfa: 'pending',
        metadata: {
          purpose: 'admin',
          adminMfaFlow: 'membership-v2',
          adminMembershipEpoch: owner.membership.sessionEpoch,
        },
      });
      expect(await prisma.session.findUnique({ where: { id: token } })).toBeNull();
      expect(
        await prisma.$transaction((tx) =>
          browser.resolveReadPrincipal(tx, { method: 'GET', headers: { cookie } }, [
            'admin.console.read',
          ]),
        ),
      ).toBeNull();
    }
    expect(await successCount(owner.userId)).toBe(0);
  });

  it('rotates a password-issued Admin cookie only after valid TOTP over HTTP', async () => {
    const owner = await enrolled();
    const http = httpsRequests();
    const login = await http
      .post('/v1/auth/admin-login')
      .set('Origin', adminOrigin)
      .set('X-Forwarded-For', '192.0.2.20')
      .send({ email: `${owner.userId}@${domain}`, password })
      .expect(200, { mfaRequired: true });
    const pending = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    const sessionId = (cookie: string) =>
      createHash('sha256').update(cookie.slice('__Host-admin-sid='.length)).digest('base64url');
    const pendingId = sessionId(pending);
    const path = '/v1/auth/admin-mfa/totp';
    const confirm = (tracker: string) =>
      http.post(path).set('X-Forwarded-For', tracker).expect('Cache-Control', 'no-store');
    const expectNoCookie = (response: request.Response) =>
      expect(response.headers['set-cookie']).toBeUndefined();
    const code = codeAt(owner.secret);

    await confirm('192.0.2.20')
      .set('Cookie', pending)
      .send({ code })
      .expect(403)
      .expect(expectNoCookie);
    await confirm('192.0.2.20')
      .set('Origin', 'https://untrusted.example.invalid')
      .set('Cookie', pending)
      .send({ code })
      .expect(403)
      .expect(expectNoCookie);
    await confirm('192.0.2.20')
      .set('Origin', adminOrigin)
      .set('Cookie', pending)
      .send({ code, recoveryCode: 'unexpected' })
      .expect(400)
      .expect(expectNoCookie);
    await http.post('/auth/admin-mfa/totp').set('Origin', adminOrigin).send({ code }).expect(404);

    const ordinary = pending.replace('__Host-admin-sid=', '__Host-sid=');
    for (const cookie of ['', ordinary, `${pending}; ${pending}`]) {
      await confirm('192.0.2.21')
        .set('Origin', adminOrigin)
        .set('Cookie', cookie)
        .send({ code })
        .expect(401)
        .expect(expectNoCookie);
    }
    await confirm('192.0.2.21')
      .set('Origin', adminOrigin)
      .set('Cookie', pending)
      .send({ code: codeAt(owner.secret) })
      .expect(429)
      .expect(expectNoCookie);
    const pendingRow = await prisma.session.findUniqueOrThrow({ where: { id: pendingId } });
    expect(pendingRow.mfa).toBe('pending');
    expect(await successCount(owner.userId)).toBe(0);

    const wrongCode = differentTotpCode(owner.secret);
    await confirm('192.0.2.23')
      .set('Origin', adminOrigin)
      .set('Cookie', pending)
      .send({ code: wrongCode })
      .expect(401)
      .expect(expectNoCookie);

    const result = await confirm('192.0.2.22')
      .set('Origin', adminOrigin)
      .set('Cookie', pending)
      .send({ code: codeAt(owner.secret) })
      .expect(200, { mfaRequired: false });
    const cookies = result.headers['set-cookie'] as unknown as string[];
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(
      /^__Host-admin-sid=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; Secure; HttpOnly; SameSite=Strict$/,
    );
    const verified = cookies[0].split(';')[0];
    expect(verified).not.toBe(pending);
    expect(await prisma.session.findUnique({ where: { id: pendingId } })).toBeNull();
    expect(await prisma.session.findUnique({ where: { id: sessionId(verified) } })).toMatchObject({
      mfa: 'verified',
      userId: owner.userId,
      createdAt: pendingRow.createdAt,
      metadata: { adminMfaMethod: 'totp' },
    });
    const read = (cookie: string) =>
      prisma.$transaction((tx) =>
        browser.resolveReadPrincipal(tx, { method: 'GET', headers: { cookie } }, [
          'admin.console.read',
        ]),
      );
    expect(await read(verified)).toEqual({ userId: owner.userId, sessionId: sessionId(verified) });
    expect(await read(pending)).toBeNull();

    for (const cookie of [pending, verified]) {
      await confirm('192.0.2.22')
        .set('Origin', adminOrigin)
        .set('Cookie', cookie)
        .send({ code: codeAt(owner.secret) })
        .expect(401)
        .expect(expectNoCookie);
    }
    expect(await successCount(owner.userId)).toBe(1);
  });

  it.each([
    { deadline: 'normal pending TTL', shortened: false, tracker: '192.0.2.91' },
    { deadline: 'shorter stored expiry', shortened: true, tracker: '192.0.2.92' },
  ])(
    'denies a challenge whose $deadline expires after successful TOTP proof over HTTPS',
    async ({ shortened, tracker }) => {
      const owner = await enrolled();
      const now = Date.now();
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(now);
        const pending = (await service.begin(owner.userId, password))!;
        if (shortened) {
          await prisma.session.update({
            where: { id: pending.session.id },
            data: { expiresAt: new Date(now + 60_000) },
          });
        }
        const pendingRow = await prisma.session.findUniqueOrThrow({
          where: { id: pending.session.id },
        });
        const claim = () =>
          prisma.mfaAuthenticator.findUniqueOrThrow({
            where: { userId: owner.userId },
            select: { lastUsedStep: true },
          });
        const priorClaim = await claim();
        const deadline = pendingRow.expiresAt.getTime();
        vi.setSystemTime(deadline - 1);
        const code = codeAt(owner.secret);
        const factors = app.get(PrismaMfaStore);
        const withLockedOwner = factors.withLockedOwner.bind(factors);
        let claimed = false;
        const proof = vi.spyOn(factors, 'withLockedOwner').mockImplementationOnce((userId, work) =>
          withLockedOwner(userId, async (tx, store) => {
            const claimStep = store.claimTotpStep?.bind(store);
            if (!claimStep) throw new Error('Transactional TOTP claim unavailable');
            const step = vi
              .spyOn(store, 'claimTotpStep')
              .mockImplementationOnce(async (...args) => {
                const accepted = await claimStep(...args);
                expect(accepted).toBe(true);
                claimed = true;
                // The actual claim succeeded in the open transaction. Advance
                // only the application clock before the locked rotation check.
                vi.setSystemTime(deadline);
                return accepted;
              });
            try {
              return await work(tx, store);
            } finally {
              step.mockRestore();
            }
          }),
        );
        let response: request.Response;
        try {
          response = await httpsRequests()
            .post('/v1/auth/admin-mfa/totp')
            .set('Origin', adminOrigin)
            .set('X-Forwarded-For', tracker)
            .set('Cookie', `__Host-admin-sid=${pending.token}`)
            .send({ code })
            .expect('Cache-Control', 'no-store');
          expect(proof).toHaveBeenCalledOnce();
          expect(claimed).toBe(true);
        } finally {
          proof.mockRestore();
        }
        // Even the successfully claimed proof must roll back.
        expect(await claim()).toEqual(priorClaim);
        expect(
          await prisma.session.findUniqueOrThrow({ where: { id: pending.session.id } }),
        ).toEqual(pendingRow);
        expect(
          await prisma.session.count({ where: { userId: owner.userId, mfa: 'verified' } }),
        ).toBe(0);
        expect(await successCount(owner.userId)).toBe(0);
        expect(response.headers['set-cookie']).toBeUndefined();
        expect(response.status).toBe(401);
        expect(response.body).toMatchObject({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Invalid administrative verification',
        });
        // A new challenge with fresh proof remains available; no lost claim
        // or session rotation can prevent the operator from retrying safely.
        const fresh = (await service.begin(owner.userId, password))!;
        expect((await service.complete(fresh.token, codeAt(owner.secret)))?.session.mfa).toBe(
          'verified',
        );
        expect(await successCount(owner.userId)).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('requires current persisted permissions for a browser POST principal', async () => {
    const resolve = (token: string, required: readonly AdminPermission[]) =>
      prisma.$transaction((tx) =>
        browser.resolvePostPrincipal(
          tx,
          { method: 'POST', headers: { origin: adminOrigin, cookie: `__Host-admin-sid=${token}` } },
          required,
        ),
      );
    const required = ['admin.console.read', 'admin.accounts.manage'] as const;

    const admin = await enrolled('ADMIN');
    const adminPending = (await service.begin(admin.userId, password))!;
    expect(await resolve(adminPending.token, ['admin.console.read'])).toBeNull();
    const adminVerified = (await service.complete(adminPending.token, codeAt(admin.secret)))!;
    expect(await resolve(adminVerified.token, ['admin.console.read'])).toEqual({
      userId: admin.userId,
      sessionId: adminVerified.session.id,
    });
    expect(await resolve(adminVerified.token, required)).toBeNull();

    const owner = await enrolled();
    const ownerPending = (await service.begin(owner.userId, password))!;
    const ownerVerified = (await service.complete(ownerPending.token, codeAt(owner.secret)))!;
    expect(await resolve(ownerVerified.token, [])).toBeNull();
    expect(await resolve(ownerVerified.token, required)).toEqual({
      userId: owner.userId,
      sessionId: ownerVerified.session.id,
    });

    await prisma.adminMembership.update({
      where: { userId: owner.userId },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantorId },
    });
    expect(await resolve(ownerVerified.token, required)).toBeNull();
  });

  it('requires a verified Admin browser POST and rolls step-up back if the command fails', async () => {
    const owner = await enrolled();
    const now = Date.now();
    const required = ['admin.accounts.manage'] as const;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(now);
      const pending = (await service.begin(owner.userId, password))!;
      const signInCode = codeAt(owner.secret);
      const browserStepUp = new PersistedAdminBrowserStepUpService(prisma, browser, stepUp);
      const post = (token: string) => ({
        method: 'POST',
        headers: { origin: adminOrigin, cookie: `__Host-admin-sid=${token}` },
      });
      const deniedCommand = vi.fn(async () => 'unexpected');
      const signInProof = { password, code: signInCode };
      expect(
        await browserStepUp.execute(post(pending.token), required, signInProof, deniedCommand),
      ).toBeNull();

      const verified = (await service.complete(pending.token, signInCode))!;
      const actor = { userId: owner.userId, sessionId: verified.session.id };
      const adminPost = post(verified.token);
      expect(
        await browserStepUp.execute(adminPost, required, signInProof, deniedCommand),
      ).toBeNull();

      vi.setSystemTime(now + 30_000);
      const freshCode = codeAt(owner.secret);
      const proof = { password, code: freshCode };
      const transaction = vi.fn(() => {
        throw new Error('Malformed proof must not open a database transaction');
      });
      const validation = new PersistedAdminBrowserStepUpService(
        { $transaction: transaction },
        browser,
        stepUp,
      );
      for (const input of [null, { ...proof, sessionId: actor.sessionId }]) {
        expect(await validation.execute(adminPost, required, input, deniedCommand)).toBeNull();
      }
      expect(transaction).not.toHaveBeenCalled();

      await expect(
        browserStepUp.execute(
          { ...adminPost, headers: { cookie: adminPost.headers.cookie } },
          required,
          proof,
          deniedCommand,
        ),
      ).rejects.toThrow('Administrative request origin not trusted');
      expect(
        await browserStepUp.execute(
          { ...adminPost, headers: { origin: adminOrigin } },
          required,
          proof,
          deniedCommand,
        ),
      ).toBeNull();
      expect(
        await browserStepUp.execute(
          adminPost,
          required,
          { password: 'incorrect-password', code: freshCode },
          deniedCommand,
        ),
      ).toBeNull();
      const where = { id: owner.userId };
      const select = { preferredLocale: true } as const;
      await expect(
        browserStepUp.execute(adminPost, required, proof, async (tx) => {
          await tx.user.update({ where, data: { preferredLocale: 'en' } });
          throw new Error('Test command failed');
        }),
      ).rejects.toThrow('Test command failed');
      expect((await prisma.user.findUniqueOrThrow({ where, select })).preferredLocale).toBeNull();

      expect(
        await browserStepUp.execute(adminPost, required, proof, (tx, resolved) => {
          expect(resolved).toEqual(actor);
          return tx.user.update({ where, data: { preferredLocale: 'en' }, select });
        }),
      ).toEqual({ preferredLocale: 'en' });
      expect((await prisma.user.findUniqueOrThrow({ where, select })).preferredLocale).toBe('en');
      expect(await browserStepUp.execute(adminPost, required, proof, deniedCommand)).toBeNull();
      expect(deniedCommand).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('binds cross-account step-up to both locked users and rolls back proof, revocation and audit together', async () => {
    const owner = await enrolled();
    const targetId = await account();
    await prisma.user.update({ where: { id: targetId }, data: { role: 'ATHLETE' } });
    const now = Date.now();
    const required = ['admin.accounts.manage'] as const;
    const browserStepUp = new PersistedAdminBrowserStepUpService(prisma, browser, stepUp);
    const status = new AdminAccountStatusService(
      prisma,
      new ConfigService({ SUPERADMIN_USER_IDS: owner.userId }),
    );
    const targetSessionId = randomUUID();
    const targetTokenId = randomBytes(32).toString('hex');
    await app.get(PrismaSessionStore).createSession({
      id: targetSessionId,
      userId: targetId,
      createdAt: new Date(now),
      lastActiveAt: new Date(now),
      expiresAt: new Date(now + 3_600_000),
    });
    await app.get(PrismaTokenStore).saveRefreshToken({
      id: targetTokenId,
      familyId: randomBytes(32).toString('hex'),
      userId: targetId,
      createdAt: new Date(now),
      expiresAt: new Date(now + 3_600_000),
      familyExpiresAt: new Date(now + 7 * 86_400_000),
      claims: { amr: ['pwd'] },
    });
    const claim = () =>
      prisma.mfaAuthenticator.findUniqueOrThrow({
        where: { userId: owner.userId },
        select: { lastUsedStep: true },
      });
    const targetState = () =>
      prisma.user.findUniqueOrThrow({
        where: { id: targetId },
        select: { status: true, authInvalidatedAt: true },
      });
    const audit = () =>
      prisma.adminAccountStatusAudit.findMany({
        where: { actorId: owner.userId, targetId },
      });
    const activeCredentials = async () => ({
      sessions: await prisma.session.count({ where: { userId: targetId } }),
      tokens: await prisma.refreshToken.count({ where: { userId: targetId, revoked: false } }),
      families: await prisma.refreshTokenFamily.count({
        where: { userId: targetId, revokedAt: null },
      }),
    });
    const denied = vi.fn(async () => 'unexpected');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(now);
      const pending = (await service.begin(owner.userId, password))!;
      const post = (token: string) => ({
        method: 'POST',
        headers: { origin: adminOrigin, cookie: `__Host-admin-sid=${token}` },
      });
      const signInCode = codeAt(owner.secret);
      expect(
        await browserStepUp.executeForTarget(
          post(pending.token),
          required,
          targetId,
          { password, code: signInCode },
          denied,
        ),
      ).toBeNull();
      const verified = (await service.complete(pending.token, signInCode))!;
      const operator = { userId: owner.userId, sessionId: verified.session.id };
      const initialClaim = await claim();
      vi.setSystemTime(now + 30_000);
      const proof = { password, code: codeAt(owner.secret) };
      const request = post(verified.token);
      expect(
        await browserStepUp.executeForTarget(
          request,
          required,
          owner.userId.toUpperCase(),
          proof,
          denied,
        ),
      ).toBeNull();
      expect(
        await browserStepUp.executeForTarget(
          { ...request, headers: { ...request.headers, cookie: `__Host-sid=${verified.token}` } },
          required,
          targetId,
          proof,
          denied,
        ),
      ).toBeNull();
      await expect(
        browserStepUp.executeForTarget(
          { ...request, headers: { ...request.headers, origin: 'https://foreign.example.test' } },
          required,
          targetId,
          proof,
          denied,
        ),
      ).rejects.toThrow('Administrative request origin not trusted');
      expect(
        await browserStepUp.executeForTarget(
          request,
          required,
          targetId,
          { ...proof, password: 'invalid password' },
          denied,
        ),
      ).toBeNull();
      expect(denied).not.toHaveBeenCalled();

      const rollback = new Error('BR43 command rollback');
      await expect(
        browserStepUp.executeForTarget(
          request,
          required,
          targetId,
          proof,
          async (tx, actor, lockedTarget) => {
            expect(actor).toEqual(operator);
            expect(lockedTarget).toBe(targetId);
            // Separate connection: both active participant rows are locked
            // before this callback, not acquired later by the status command.
            expect(
              await prisma.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "users"
          WHERE "id" = ${owner.userId} OR "id" = ${lockedTarget}
          FOR UPDATE SKIP LOCKED
        `,
            ).toEqual([]);
            expect(
              await status.transitionWithinTransaction(tx, actor.userId, {
                targetId: lockedTarget,
                action: 'SUSPEND',
                expectedStatus: 'ACTIVE',
                reasonCode: 'SECURITY',
              }),
            ).toEqual({ kind: 'changed', status: 'SUSPENDED' });
            expect(await tx.adminAccountStatusAudit.count({ where: { targetId } })).toBe(1);
            throw rollback;
          },
        ),
      ).rejects.toBe(rollback);
      expect(await claim()).toEqual(initialClaim);
      expect(await targetState()).toEqual({ status: 'ACTIVE', authInvalidatedAt: null });
      expect(await activeCredentials()).toEqual({ sessions: 1, tokens: 1, families: 1 });
      expect(await audit()).toEqual([]);

      expect(
        await browserStepUp.executeForTarget(
          request,
          required,
          targetId.toUpperCase(),
          proof,
          (tx, actor, lockedTarget) =>
            status.transitionWithinTransaction(tx, actor.userId, {
              targetId: lockedTarget,
              action: 'SUSPEND',
              expectedStatus: 'ACTIVE',
              reasonCode: 'SECURITY',
            }),
        ),
      ).toEqual({ kind: 'changed', status: 'SUSPENDED' });
      expect(await targetState()).toMatchObject({
        status: 'SUSPENDED',
        authInvalidatedAt: expect.any(Date),
      });
      expect(await activeCredentials()).toEqual({ sessions: 0, tokens: 0, families: 0 });
      expect(await audit()).toEqual([
        expect.objectContaining({
          actorId: owner.userId,
          targetId,
          action: 'SUSPEND',
          fromStatus: 'ACTIVE',
          toStatus: 'SUSPENDED',
          reasonCode: 'SECURITY',
        }),
      ]);
      expect(
        (await prisma.session.findUniqueOrThrow({ where: { id: operator.sessionId } })).userId,
      ).toBe(owner.userId);
      expect(
        await browserStepUp.executeForTarget(request, required, targetId, proof, denied),
      ).toBeNull();
      expect(denied).not.toHaveBeenCalled();

      vi.setSystemTime(now + 60_000);
      expect(
        await browserStepUp.executeForTarget(
          request,
          required,
          targetId,
          { password, code: codeAt(owner.secret) },
          (tx, actor, lockedTarget) =>
            status.transitionWithinTransaction(tx, actor.userId, {
              targetId: lockedTarget,
              action: 'REACTIVATE',
              expectedStatus: 'SUSPENDED',
              reasonCode: 'ERROR_CORRECTION',
            }),
        ),
      ).toEqual({ kind: 'changed', status: 'ACTIVE' });
      expect(await activeCredentials()).toEqual({ sessions: 0, tokens: 0, families: 0 });
      expect(await audit()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);

  function membershipStepUp(operatorIds: string) {
    return new PersistedAdminMembershipStepUpService(
      new PersistedAdminBrowserStepUpService(prisma, browser, stepUp),
      new AdminMembershipMutationService(new ConfigService({ SUPERADMIN_USER_IDS: operatorIds })),
    );
  }

  it('admits role mutation only from an exact verified Admin cookie and fresh proof, then denies replay', async () => {
    const owner = await enrolled();
    const targetId = await account();
    const adapter = membershipStepUp(owner.userId);
    const now = Date.now();
    const grant = {
      intent: {
        targetId: targetId.toUpperCase(),
        action: 'GRANT',
        newRole: 'ADMIN',
        expected: null,
      },
      reasonCode: 'POLICY',
    };
    const post = (token: string) => ({
      method: 'POST',
      headers: { origin: adminOrigin, cookie: `__Host-admin-sid=${token}` },
    });
    const claim = () =>
      prisma.mfaAuthenticator.findUniqueOrThrow({
        where: { userId: owner.userId },
        select: { lastUsedStep: true },
      });
    const audit = () => prisma.adminMembershipAudit.findMany({ where: { targetId } });
    const targetSession = async (purpose: string) => {
      const id = randomUUID();
      await prisma.session.create({
        data: {
          id,
          userId: targetId,
          createdAt: new Date(now),
          lastActiveAt: new Date(now),
          expiresAt: new Date(now + 3_600_000),
          metadata: { purpose },
        },
      });
      return id;
    };
    const ordinarySession = await targetSession('user');
    const adminSession = await targetSession('admin');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(now);
      const pending = (await service.begin(owner.userId, password))!;
      const signInCode = codeAt(owner.secret);
      expect(
        await adapter.execute(post(pending.token), {
          command: grant,
          proof: { password, code: signInCode },
        }),
      ).toBeNull();
      const verified = (await service.complete(pending.token, signInCode))!;
      const prior = await claim();
      vi.setSystemTime(now + 30_000);
      const proof = { password, code: codeAt(owner.secret) };
      const req = post(verified.token);
      const input = { command: grant, proof };
      expect(await adapter.execute(req, { ...input, actorId: owner.userId })).toBeNull();
      expect(
        await adapter.execute(req, {
          ...input,
          command: { ...grant, intent: { ...grant.intent, targetId: owner.userId.toUpperCase() } },
        }),
      ).toBeNull();
      expect(
        await adapter.execute(
          { ...req, headers: { ...req.headers, cookie: `__Host-sid=${verified.token}` } },
          input,
        ),
      ).toBeNull();
      await expect(
        adapter.execute(
          { ...req, headers: { ...req.headers, origin: 'https://foreign.example.test' } },
          input,
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(
        await adapter.execute(req, { ...input, proof: { ...proof, password: 'invalid password' } }),
      ).toBeNull();
      expect(
        await adapter.execute(req, {
          ...input,
          proof: { ...proof, code: differentTotpCode(owner.secret) },
        }),
      ).toBeNull();
      expect(await claim()).toEqual(prior);
      expect(await audit()).toEqual([]);
      expect(await prisma.adminMembership.findUnique({ where: { userId: targetId } })).toBeNull();
      const result = await adapter.execute(req, input);
      expect(result).toMatchObject({
        role: 'ADMIN',
        status: 'ACTIVE',
        auditId: expect.any(String),
      });
      expect(await audit()).toEqual([
        expect.objectContaining({
          id: result?.auditId,
          actorId: owner.userId,
          targetId,
          action: 'GRANT',
          fromRole: null,
          fromStatus: null,
          toRole: 'ADMIN',
          toStatus: 'ACTIVE',
          reasonCode: 'POLICY',
        }),
      ]);
      expect(await claim()).not.toEqual(prior);
      const current = await prisma.adminMembership.findUniqueOrThrow({
        where: { userId: targetId },
      });
      expect(await prisma.session.findUnique({ where: { id: adminSession } })).toBeNull();
      expect(await prisma.session.findUnique({ where: { id: ordinarySession } })).not.toBeNull();
      expect(
        await prisma.session.findUnique({ where: { id: verified.session.id } }),
      ).not.toBeNull();
      const revoke = {
        intent: {
          targetId,
          action: 'REVOKE',
          expectedRole: current.role,
          expectedEpoch: current.sessionEpoch,
        },
        reasonCode: 'SECURITY',
      };
      // Same TOTP cannot be used for a different valid mutation either.
      expect(await adapter.execute(req, { command: revoke, proof })).toBeNull();
      expect(await audit()).toHaveLength(1);
      vi.setSystemTime(now + 60_000);
      expect(
        await adapter.execute(req, {
          command: revoke,
          proof: { password, code: codeAt(owner.secret) },
        }),
      ).toMatchObject({ role: 'ADMIN', status: 'REVOKED' });
      expect(await audit()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);

  it('rolls back the actual fresh TOTP claim, membership and session deletion on a database audit failure', async () => {
    const owner = await enrolled();
    const targetId = await account();
    const membership = await prisma.adminMembership.create({
      data: {
        userId: targetId,
        role: 'ADMIN',
        status: 'ACTIVE',
        origin: 'EXPLICIT_ASSIGNMENT',
        grantedAt: new Date(),
        grantedById: grantorId,
      },
    });
    const now = Date.now();
    const sessionId = randomUUID();
    await prisma.session.create({
      data: {
        id: sessionId,
        userId: targetId,
        createdAt: new Date(now),
        lastActiveAt: new Date(now),
        expiresAt: new Date(now + 3_600_000),
        metadata: { purpose: 'admin' },
      },
    });
    const adapter = membershipStepUp(owner.userId);
    const claim = () =>
      prisma.mfaAuthenticator.findUniqueOrThrow({
        where: { userId: owner.userId },
        select: { lastUsedStep: true },
      });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(now);
      const pending = (await service.begin(owner.userId, password))!;
      const verified = (await service.complete(pending.token, codeAt(owner.secret)))!;
      const prior = await claim();
      vi.setSystemTime(now + 30_000);
      const req = {
        method: 'POST',
        headers: { origin: adminOrigin, cookie: `__Host-admin-sid=${verified.token}` },
      };
      const input = {
        command: {
          intent: {
            targetId,
            action: 'REVOKE',
            expectedRole: membership.role,
            expectedEpoch: membership.sessionEpoch,
          },
          reasonCode: 'SECURITY',
        },
        proof: { password, code: codeAt(owner.secret) },
      };

      // Persisted authority alone is insufficient during compatibility.
      await expect(membershipStepUp(grantorId).execute(req, input)).rejects.toMatchObject({
        status: 403,
      });
      expect(await claim()).toEqual(prior);
      expect(await prisma.adminMembership.findUnique({ where: { userId: targetId } })).toEqual(
        membership,
      );
      expect(await prisma.adminMembershipAudit.count({ where: { targetId } })).toBe(0);

      // Disposable DB only: exercise a real INSERT failure, not a mock writer.
      await prisma.$executeRaw`CREATE FUNCTION br47_test_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture role audit rejection'; END; $$`;
      try {
        await prisma.$executeRaw`CREATE TRIGGER br47_test_reject_audit BEFORE INSERT ON admin_membership_audit FOR EACH ROW EXECUTE FUNCTION br47_test_reject_audit()`;
        try {
          await expect(adapter.execute(req, input)).rejects.toThrow();
          expect(await claim()).toEqual(prior);
          expect(await prisma.adminMembership.findUnique({ where: { userId: targetId } })).toEqual(
            membership,
          );
          expect(await prisma.session.findUnique({ where: { id: sessionId } })).not.toBeNull();
          expect(await prisma.adminMembershipAudit.count({ where: { targetId } })).toBe(0);
        } finally {
          await prisma.$executeRaw`DROP TRIGGER br47_test_reject_audit ON admin_membership_audit`;
        }
      } finally {
        await prisma.$executeRaw`DROP FUNCTION br47_test_reject_audit()`;
      }
      // The same fresh code can now be used because the failed transaction was rolled back.
      expect(await adapter.execute(req, input)).toMatchObject({ status: 'REVOKED', role: 'ADMIN' });
      expect(await claim()).not.toEqual(prior);
      expect(await prisma.session.findUnique({ where: { id: sessionId } })).toBeNull();
      expect(await prisma.adminMembershipAudit.count({ where: { targetId } })).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);

  it('denies a verified Admin without persisted role-assignment permission before consuming proof', async () => {
    const owner = await enrolled('ADMIN');
    const targetId = await account();
    const adapter = membershipStepUp(owner.userId);
    const now = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(now);
      const pending = (await service.begin(owner.userId, password))!;
      const verified = (await service.complete(pending.token, codeAt(owner.secret)))!;
      const claim = () =>
        prisma.mfaAuthenticator.findUniqueOrThrow({
          where: { userId: owner.userId },
          select: { lastUsedStep: true },
        });
      const prior = await claim();
      vi.setSystemTime(now + 30_000);
      expect(
        await adapter.execute(
          {
            method: 'POST',
            headers: { origin: adminOrigin, cookie: `__Host-admin-sid=${verified.token}` },
          },
          {
            command: {
              intent: { targetId, action: 'GRANT', newRole: 'SUPER_ADMIN', expected: null },
              reasonCode: 'POLICY',
            },
            proof: { password, code: codeAt(owner.secret) },
          },
        ),
      ).toBeNull();
      expect(await claim()).toEqual(prior);
      expect(await prisma.adminMembership.findUnique({ where: { userId: targetId } })).toBeNull();
      expect(await prisma.adminMembershipAudit.count({ where: { targetId } })).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['membership', 'session'] as const)(
    'does not run the role writer when %s authority disappears after admission',
    async (revoked) => {
      const owner = await enrolled();
      const targetId = await account();
      const adapter = membershipStepUp(owner.userId);
      const passwords = app.get(PasswordHasher);
      const verify = passwords.verify.bind(passwords);
      const now = Date.now();
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(now);
        const pending = (await service.begin(owner.userId, password))!;
        const verified = (await service.complete(pending.token, codeAt(owner.secret)))!;
        const claim = () =>
          prisma.mfaAuthenticator.findUniqueOrThrow({
            where: { userId: owner.userId },
            select: { lastUsedStep: true },
          });
        const prior = await claim();
        vi.setSystemTime(now + 30_000);
        const verification = vi
          .spyOn(passwords, 'verify')
          .mockImplementationOnce(async (submitted, storedHash) => {
            const matches = await verify(submitted, storedHash);
            if (revoked === 'membership') {
              await prisma.adminMembership.update({
                where: { userId: owner.userId },
                data: { role: 'ADMIN' },
              });
            } else {
              await prisma.session.delete({ where: { id: verified.session.id } });
            }
            return matches;
          });
        try {
          expect(
            await adapter.execute(
              {
                method: 'POST',
                headers: { origin: adminOrigin, cookie: `__Host-admin-sid=${verified.token}` },
              },
              {
                command: {
                  intent: { targetId, action: 'GRANT', newRole: 'ADMIN', expected: null },
                  reasonCode: 'POLICY',
                },
                proof: { password, code: codeAt(owner.secret) },
              },
            ),
          ).toBeNull();
          expect(verification).toHaveBeenCalledOnce();
        } finally {
          verification.mockRestore();
        }
        expect(await claim()).toEqual(prior);
        expect(await prisma.adminMembership.findUnique({ where: { userId: targetId } })).toBeNull();
        expect(await prisma.adminMembershipAudit.count({ where: { targetId } })).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(['membership', 'session'] as const)(
    'denies cross-account step-up when %s is revoked after browser admission',
    async (revoked) => {
      const owner = await enrolled();
      const targetId = await account();
      const passwords = app.get(PasswordHasher);
      const verify = passwords.verify.bind(passwords);
      const now = Date.now();
      const browserStepUp = new PersistedAdminBrowserStepUpService(prisma, browser, stepUp);
      const command = vi.fn(async () => 'unexpected');
      const claim = () =>
        prisma.mfaAuthenticator.findUniqueOrThrow({
          where: { userId: owner.userId },
          select: { lastUsedStep: true },
        });
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(now);
        const pending = (await service.begin(owner.userId, password))!;
        const verified = (await service.complete(pending.token, codeAt(owner.secret)))!;
        const priorClaim = await claim();
        const target = await prisma.user.findUniqueOrThrow({ where: { id: targetId } });
        vi.setSystemTime(now + 30_000);
        const verification = vi
          .spyOn(passwords, 'verify')
          .mockImplementationOnce(async (submitted, storedHash) => {
            const matches = await verify(submitted, storedHash);
            expect(matches).toBe(true);
            if (revoked === 'membership') {
              await prisma.adminMembership.update({
                where: { userId: owner.userId },
                data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantorId },
              });
            } else {
              await prisma.session.delete({ where: { id: verified.session.id } });
            }
            return matches;
          });
        try {
          expect(
            await browserStepUp.executeForTarget(
              {
                method: 'POST',
                headers: { origin: adminOrigin, cookie: `__Host-admin-sid=${verified.token}` },
              },
              ['admin.accounts.manage'],
              targetId,
              { password, code: codeAt(owner.secret) },
              command,
            ),
          ).toBeNull();
          expect(verification).toHaveBeenCalledOnce();
        } finally {
          verification.mockRestore();
        }
        expect(command).not.toHaveBeenCalled();
        expect(await claim()).toEqual(priorClaim);
        expect(await prisma.user.findUniqueOrThrow({ where: { id: targetId } })).toEqual(target);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('rejects a password that changed between verification and the command transaction', async () => {
    const owner = await enrolled();
    const passwords = app.get(PasswordHasher);
    const replacementPassword = 'Test-only replaced Admin password';
    const replacementHash = await passwords.hash(replacementPassword);
    const verify = passwords.verify.bind(passwords);
    const now = Date.now();
    const required = ['admin.accounts.manage'] as const;
    const command = vi.fn(async () => 'done');

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(now);
      const pending = (await service.begin(owner.userId, password))!;
      const verified = (await service.complete(pending.token, codeAt(owner.secret)))!;
      const actor = { userId: owner.userId, sessionId: verified.session.id };
      vi.setSystemTime(now + 30_000);
      const code = codeAt(owner.secret);
      const verification = vi
        .spyOn(passwords, 'verify')
        .mockImplementationOnce(async (submitted, storedHash) => {
          const matches = await verify(submitted, storedHash);
          // Isolate the password equality check from the independent session fence.
          await prisma.user.update({
            where: { id: owner.userId },
            data: { passwordHash: replacementHash },
          });
          return matches;
        });
      try {
        expect(await stepUp.execute(actor, required, { password, code }, command)).toBeNull();
        expect(command).not.toHaveBeenCalled();
      } finally {
        verification.mockRestore();
      }

      expect(
        await stepUp.execute(actor, required, { password: replacementPassword, code }, command),
      ).toBe('done');
      expect(command).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['owner', 'cross-account'] as const)(
    'rolls back the TOTP claim when the Admin session expires during step-up (%s)',
    async (scope) => {
      const owner = await enrolled();
      const targetId = await account();
      const browserStepUp = new PersistedAdminBrowserStepUpService(prisma, browser, stepUp);
      const authority = app.get(PersistedAdminSessionAuthorityService);
      const permits = authority.permits.bind(authority);
      const now = Date.now();
      const required = ['admin.accounts.manage'] as const;
      const command = vi.fn(async () => 'unexpected');
      const readClaim = () =>
        prisma.mfaAuthenticator.findUniqueOrThrow({
          where: { userId: owner.userId },
          select: { lastUsedStep: true },
        });

      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(now);
        const pending = (await service.begin(owner.userId, password))!;
        const verified = (await service.complete(pending.token, codeAt(owner.secret)))!;
        const actor = { userId: owner.userId, sessionId: verified.session.id };
        const signInClaim = await readClaim();

        vi.setSystemTime(now + 30_000);
        const code = codeAt(owner.secret);
        const authorityCheck = vi
          .spyOn(authority, 'permits')
          .mockImplementationOnce(permits)
          .mockImplementationOnce((...args) => {
            vi.setSystemTime(verified.session.lastActiveAt.getTime() + ADMIN_SESSION_IDLE_TTL_MS);
            return permits(...args);
          });
        try {
          const result =
            scope === 'owner'
              ? await stepUp.execute(actor, required, { password, code }, command)
              : await browserStepUp.executeForTarget(
                  {
                    method: 'POST',
                    headers: { origin: adminOrigin, cookie: `__Host-admin-sid=${verified.token}` },
                  },
                  required,
                  targetId,
                  { password, code },
                  command,
                );
          expect(result).toBeNull();
          expect(authorityCheck).toHaveBeenCalledTimes(2);
          expect(command).not.toHaveBeenCalled();
          expect(await readClaim()).toEqual(signInClaim);
        } finally {
          authorityCheck.mockRestore();
        }
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(['revoked', 'expired'] as const)(
    'denies step-up for a pending or %s session',
    async (status) => {
      const owner = await enrolled();
      const now = Date.now();
      const required = ['admin.accounts.manage'] as const;
      const command = vi.fn(async () => 'unexpected');
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(now);
        const pending = (await service.begin(owner.userId, password))!;
        const signInCode = codeAt(owner.secret);
        const pendingActor = { userId: owner.userId, sessionId: pending.session.id };
        expect(
          await stepUp.execute(pendingActor, required, { password, code: signInCode }, command),
        ).toBeNull();

        const verified = (await service.complete(pending.token, signInCode))!;
        const actor = { userId: owner.userId, sessionId: verified.session.id };
        if (status === 'revoked') {
          await prisma.adminMembership.update({
            where: { userId: owner.userId },
            data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantorId },
          });
        }
        vi.setSystemTime(now + (status === 'expired' ? ADMIN_SESSION_IDLE_TTL_MS : 30_000));
        expect(
          await stepUp.execute(actor, required, { password, code: codeAt(owner.secret) }, command),
        ).toBeNull();
        expect(command).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('resolves protected reads only from live verified TOTP browser cookies', async () => {
    const owner = await enrolled();
    expect(await service.begin(owner.userId, 'incorrect')).toBeNull();
    const pending = (await service.begin(owner.userId, password))!;
    expect(pending.session.mfa).toBe('pending');
    const digest = createHash('sha256').update(pending.token).digest('base64url');
    expect(pending.session.id).toBe(digest);
    expect(pending.session.metadata).toMatchObject({
      purpose: 'admin',
      adminMfaFlow: 'membership-v2',
      adminMembershipEpoch: owner.membership.sessionEpoch,
    });
    const read = (cookie: string) =>
      prisma.$transaction((tx) =>
        browser.resolveReadPrincipal(tx, { method: 'GET', headers: { cookie } }, [
          'admin.console.read',
          'admin.accounts.read',
        ]),
      );
    const pendingCookie = `__Host-admin-sid=${pending.token}`;
    expect(await read(pendingCookie)).toBeNull();
    const verified = (await service.complete(pending.token, codeAt(owner.secret)))!;
    expect(verified.session.id).not.toBe(pending.session.id);
    expect(verified.session.createdAt).toEqual(pending.session.createdAt);
    expect(verified.session.metadata).toMatchObject({ adminMfaMethod: 'totp' });
    expect(await prisma.session.findUnique({ where: { id: pending.session.id } })).toBeNull();
    expect(await prisma.session.findUnique({ where: { id: verified.session.id } })).toMatchObject({
      mfa: 'verified',
      userId: owner.userId,
    });
    const principal = { userId: owner.userId, sessionId: verified.session.id };
    const verifiedCookie = `__Host-admin-sid=${verified.token}`;
    expect(await read(verifiedCookie)).toEqual(principal);
    expect(await read(pendingCookie)).toBeNull();
    expect(await read(`__Host-sid=${verified.token}`)).toBeNull();
    expect(await service.complete(pending.token, codeAt(owner.secret))).toBeNull();
    expect(await successCount(owner.userId)).toBe(1);

    const admin = await request(legacyApp.getHttpServer())
      .get('/auth/admin-session')
      .set('Cookie', `__Host-admin-sid=${verified.token}`);
    expect(admin.status).toBe(401);
    const ordinary = await request(legacyApp.getHttpServer())
      .get('/users/me')
      .set('Cookie', `__Host-sid=${verified.token}`);
    expect(ordinary.status).toBe(401);

    await prisma.adminMembership.update({
      where: { userId: owner.userId },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantorId },
    });
    expect(await read(verifiedCookie)).toBeNull();
    await prisma.adminMembership.update({
      where: { userId: owner.userId },
      data: { status: 'ACTIVE', revokedAt: null, revokedById: null },
    });
    expect(await read(verifiedCookie)).toBeNull();
  });

  it('returns the existing Admin identity contract from a verified persisted browser session', async () => {
    const owner = await enrolled();
    const pending = (await service.begin(owner.userId, password))!;
    const proof = (await service.begin(owner.userId, password))!;
    const verified = (await service.complete(proof.token, codeAt(owner.secret)))!;
    const verifiedCookie = `__Host-admin-sid=${verified.token}`;
    const pendingCookie = `__Host-admin-sid=${pending.token}`;
    const ordinaryCookie = `__Host-sid=${verified.token}`;
    const neutral = '/auth/admin-session';
    const versioned = '/v1/auth/admin-session';
    await request(legacyApp.getHttpServer())
      .get(versioned)
      .set('Cookie', verifiedCookie)
      .expect(401);

    // An activity command would be eligible to advance the idle timer.
    const readTime = verified.session.lastActiveAt.getTime() + 120_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(readTime);
    try {
      const http = httpsRequests();
      const expectNoCookie = (response: request.Response) =>
        expect(response.headers['set-cookie']).toBeUndefined();
      const read = (path = versioned) =>
        http
          .get(path)
          .set('X-Forwarded-For', '192.0.2.40')
          .expect('Cache-Control', 'no-store')
          .expect(expectNoCookie);
      const identity = { id: owner.userId, role: 'ADMIN' };

      await read(neutral).set('Cookie', verifiedCookie).expect(200, identity);
      await read()
        .set('Origin', adminOrigin)
        .set('Cookie', `${ordinaryCookie}; ${verifiedCookie}`)
        .expect(200, identity);
      await http
        .head(versioned)
        .set('X-Forwarded-For', '192.0.2.40')
        .set('Cookie', verifiedCookie)
        .expect('Cache-Control', 'no-store')
        .expect(200)
        .expect(expectNoCookie);

      await read()
        .set('Origin', 'https://untrusted.example.invalid')
        .set('Cookie', verifiedCookie)
        .expect(403);
      await read().expect(401);
      for (const cookie of [
        pendingCookie,
        ordinaryCookie,
        `${verifiedCookie}; ${verifiedCookie}`,
      ]) {
        await read().set('Cookie', cookie).expect(401);
      }
      expect(
        await prisma.session.findUniqueOrThrow({ where: { id: verified.session.id } }),
      ).toMatchObject({
        lastActiveAt: verified.session.lastActiveAt,
        expiresAt: verified.session.expiresAt,
      });

      clock.mockReturnValue(verified.session.expiresAt.getTime());
      await read().set('Cookie', verifiedCookie).expect(401);
      clock.mockReturnValue(readTime);

      await prisma.adminMembership.update({
        where: { userId: owner.userId },
        data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantorId },
      });
      await read().set('Cookie', verifiedCookie).expect(401);
    } finally {
      clock.mockRestore();
    }
  });

  it('signs out only the presented membership-v2 browser session over HTTP', async () => {
    const owner = await enrolled();
    const pending = (await service.begin(owner.userId, password))!;
    const rotating = (await service.begin(owner.userId, password))!;
    const verified = (await service.complete(rotating.token, codeAt(owner.secret)))!;
    const preserved = [];
    const now = new Date();
    for (const metadata of [
      { purpose: 'user', adminMfaFlow: 'membership-v2' },
      { purpose: 'admin', adminMfaFlow: 'challenge-v1' },
    ]) {
      const token = randomBytes(32).toString('base64url');
      const id = createHash('sha256').update(token).digest('base64url');
      await prisma.session.create({
        data: {
          id,
          userId: owner.userId,
          mfa: 'verified',
          metadata,
          createdAt: now,
          lastActiveAt: now,
          expiresAt: new Date(now.getTime() + 60_000),
        },
      });
      preserved.push({ id, token });
    }
    const http = httpsRequests();
    const ordinaryCookie = `__Host-sid=${preserved[0]!.token}`;
    const cleared = '__Host-admin-sid=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict';
    const signOut = async (token: string, path = '/v1/auth/admin-sign-out') => {
      const response = await http
        .post(path)
        .set('Origin', adminOrigin)
        .set('Cookie', `${ordinaryCookie}; __Host-admin-sid=${token}`)
        .expect('Cache-Control', 'no-store')
        .expect(204);
      expect(response.text).toBe('');
      expect(response.headers['set-cookie']).toEqual([cleared]);
    };
    const exists = (id: string) => prisma.session.count({ where: { id } });

    await http
      .post('/v1/auth/admin-sign-out')
      .set('Origin', 'https://untrusted.example.invalid')
      .set('Cookie', `__Host-admin-sid=${verified.token}`)
      .expect(403)
      .expect((response) => expect(response.headers['set-cookie']).toBeUndefined());
    await signOut(rotating.token, '/auth/admin-sign-out');
    expect(await exists(verified.session.id)).toBe(1);
    await prisma.adminMembership.update({
      where: { userId: owner.userId },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantorId },
    });
    await Promise.all([signOut(verified.token), signOut(verified.token)]);
    expect(await exists(verified.session.id)).toBe(0);
    expect(await exists(pending.session.id)).toBe(1);

    await prisma.session.update({
      where: { id: pending.session.id },
      data: { expiresAt: now },
    });
    await signOut(pending.token);
    expect(await exists(pending.session.id)).toBe(0);
    for (const { id, token } of preserved) {
      await signOut(token);
      expect(await exists(id)).toBe(1);
    }
    const missing = await http
      .post('/v1/auth/admin-sign-out')
      .set('Origin', adminOrigin)
      .set('Cookie', ordinaryCookie)
      .expect('Cache-Control', 'no-store')
      .expect(204);
    expect(missing.headers['set-cookie']).toEqual([cleared]);
  });

  it('records activity over the v1 route only for a current verified Admin cookie', async ({
    onTestFinished,
  }) => {
    const owner = await enrolled();
    const pending = (await service.begin(owner.userId, password))!;
    const proof = (await service.begin(owner.userId, password))!;
    const verified = (await service.complete(proof.token, codeAt(owner.secret)))!;
    const where = { id: verified.session.id };
    const oldActivity = verified.session.lastActiveAt;
    const activityTime = oldActivity.getTime() + 120_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(activityTime);
    onTestFinished(() => {
      clock.mockRestore();
    });

    const http = httpsRequests();
    const path = '/v1/auth/admin-session/activity';
    const verifiedCookie = `__Host-admin-sid=${verified.token}`;
    const activity = (cookie: string, origin = adminOrigin) =>
      http
        .post(path)
        .set('Origin', origin)
        .set('Cookie', cookie)
        .expect('Cache-Control', 'no-store');

    await activity(verifiedCookie, 'https://untrusted.example.invalid').expect(403);
    await http
      .post(path)
      .set('Cookie', verifiedCookie)
      .expect('Cache-Control', 'no-store')
      .expect(403);
    await activity(`__Host-sid=${verified.token}`).expect(401);
    await activity(`__Host-admin-sid=${pending.token}`).expect(401);
    expect(await prisma.session.findUniqueOrThrow({ where })).toMatchObject({
      lastActiveAt: oldActivity,
    });
    const recorded = await activity(verifiedCookie).expect(204);
    expect(recorded.text).toBe('');
    expect(recorded.headers['set-cookie']).toBeUndefined();
    const touched = await prisma.session.findUniqueOrThrow({ where });
    expect(touched.lastActiveAt.getTime()).toBe(activityTime);
    expect(touched.expiresAt).toEqual(verified.session.expiresAt);
    await activity(verifiedCookie).expect(204);
    expect(await prisma.session.findUniqueOrThrow({ where })).toEqual(touched);

    await prisma.adminMembership.update({
      where: { userId: owner.userId },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantorId },
    });
    await activity(verifiedCookie).expect(401);
    expect(await prisma.session.findUniqueOrThrow({ where })).toEqual(touched);
    await http.post('/auth/admin-session/activity').set('Origin', adminOrigin).expect(404);
  });

  it('revokes all persisted Admin sessions through the replacement HTTP binding', async () => {
    const owner = await enrolled();
    const pending = (await service.begin(owner.userId, password))!;
    const proof = (await service.begin(owner.userId, password))!;
    const verified = (await service.complete(proof.token, codeAt(owner.secret)))!;
    const ordinaryToken = randomBytes(32).toString('base64url');
    const ordinaryId = createHash('sha256').update(ordinaryToken).digest('base64url');
    const now = new Date();
    await prisma.session.create({
      data: {
        id: ordinaryId,
        userId: owner.userId,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
      },
    });

    const path = '/v1/auth/admin-sessions/revoke-all';
    const ordinaryCookie = `__Host-sid=${ordinaryToken}`;
    const cookie = `${ordinaryCookie}; __Host-admin-sid=${verified.token}`;
    await request(legacyApp.getHttpServer())
      .post(path)
      .set('Origin', legacyOrigin)
      .set('Cookie', cookie)
      .expect(401);

    const http = httpsRequests();
    const revoke = (cookies: string) =>
      http
        .post(path)
        .set('Origin', adminOrigin)
        .set('Cookie', cookies)
        .expect('Cache-Control', 'no-store');
    const expectNoCookie = (response: request.Response) =>
      expect(response.headers['set-cookie']).toBeUndefined();

    await http
      .post(path)
      .set('Cookie', cookie)
      .expect('Cache-Control', 'no-store')
      .expect(403)
      .expect(expectNoCookie);
    await http
      .post(path)
      .set('Origin', 'https://untrusted.example.invalid')
      .set('Cookie', cookie)
      .expect('Cache-Control', 'no-store')
      .expect(403)
      .expect(expectNoCookie);
    await revoke(ordinaryCookie).expect(401).expect(expectNoCookie);
    await revoke(`__Host-admin-sid=${pending.token}`).expect(401).expect(expectNoCookie);
    expect(await prisma.session.findUnique({ where: { id: verified.session.id } })).not.toBeNull();

    const revoked = await revoke(cookie).expect(204);
    expect(revoked.text).toBe('');
    expect(revoked.headers['set-cookie']).toEqual([
      '__Host-admin-sid=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict',
    ]);
    expect(await prisma.session.findUnique({ where: { id: verified.session.id } })).toBeNull();
    expect(await prisma.session.findUnique({ where: { id: pending.session.id } })).toBeNull();
    expect(await prisma.session.findUnique({ where: { id: ordinaryId } })).not.toBeNull();
    await http
      .post('/auth/admin-sessions/revoke-all')
      .set('Origin', adminOrigin)
      .set('Cookie', cookie)
      .expect('Cache-Control', 'no-store')
      .expect(401)
      .expect(expectNoCookie);
  });

  it('carries the Admin session lifecycle over HTTPS using separate cookie jars', async () => {
    const owner = await enrolled();
    const ordinaryToken = randomBytes(32).toString('base64url');
    const digest = (token: string) => createHash('sha256').update(token).digest('base64url');
    const ordinaryId = digest(ordinaryToken);
    const now = new Date();
    await prisma.session.create({
      data: {
        id: ordinaryId,
        userId: owner.userId,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
      },
    });

    const first = request.agent(adminOrigin, { ca: certificate });
    const second = request.agent(adminOrigin, { ca: certificate });
    const post = (client: request.Agent, path: string) =>
      client
        .post(`/v1/auth/${path}`)
        .set('Origin', adminOrigin)
        .set('X-Forwarded-For', '192.0.2.30')
        .expect('Cache-Control', 'no-store');
    const read = (client: request.Agent) =>
      client
        .get('/v1/auth/admin-session')
        .set('X-Forwarded-For', '192.0.2.30')
        .expect('Cache-Control', 'no-store');
    const adminCookie = (result: request.Response) => {
      const cookies = result.headers['set-cookie'] as unknown as string[];
      expect(cookies).toHaveLength(1);
      expect(cookies[0]).toMatch(
        /^__Host-admin-sid=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; Secure; HttpOnly; SameSite=Strict$/,
      );
      return cookies[0].split(';')[0];
    };
    const stored = (cookie: string) =>
      prisma.session.findUnique({
        where: { id: digest(cookie.slice('__Host-admin-sid='.length)) },
      });
    const login = async (client: request.Agent) =>
      adminCookie(
        await post(client, 'admin-login')
          .send({ email: `${owner.userId}@${domain}`, password })
          .expect(200, { mfaRequired: true }),
      );
    const cleared = '__Host-admin-sid=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict';

    const firstPending = await login(first);
    await read(first).expect(401);
    const verified = adminCookie(
      await post(first, 'admin-mfa/totp')
        .send({ code: codeAt(owner.secret) })
        .expect(200, { mfaRequired: false }),
    );
    expect(verified).not.toBe(firstPending);
    expect(await stored(firstPending)).toBeNull();
    await read(first).expect(200, { id: owner.userId, role: 'ADMIN' });
    await read(second).expect(401);
    await post(first, 'admin-session/activity').expect(204);

    const secondPending = await login(second);
    expect(await stored(secondPending)).toMatchObject({ mfa: 'pending' });
    const signOut = await post(second, 'admin-sign-out').expect(204);
    expect(signOut.headers['set-cookie']).toEqual([cleared]);
    expect(await stored(secondPending)).toBeNull();
    await read(first).expect(200, { id: owner.userId, role: 'ADMIN' });

    const thirdPending = await login(second);
    expect(await stored(thirdPending)).toMatchObject({ mfa: 'pending' });
    const revoked = await post(first, 'admin-sessions/revoke-all').expect(204);
    expect(revoked.headers['set-cookie']).toEqual([cleared]);
    await read(first).expect(401);
    expect(await stored(verified)).toBeNull();
    expect(await stored(thirdPending)).toBeNull();
    expect(await prisma.session.findUnique({ where: { id: ordinaryId } })).not.toBeNull();
    expect(await successCount(owner.userId)).toBe(1);
  });

  it('carries Admin MFA cookies and the exact Origin through the real Next.js rewrite', async () => {
    const proxy = await startAdminNextProxy(adminOrigin, certificate);
    try {
      selectAdminOrigin(proxy.origin);
      const owner = await enrolled();
      const client = request
        .agent(proxy.origin, { ca: proxy.certificate })
        .set('X-Forwarded-For', '192.0.2.50');
      const post = (path: string, origin = proxy.origin) =>
        client
          .post(`/backend/v1/auth/${path}`)
          .set('Origin', origin)
          .expect('Cache-Control', 'no-store');
      const read = () =>
        client.get('/backend/v1/auth/admin-session').expect('Cache-Control', 'no-store');
      const browserCookie = (response: request.Response) => {
        const cookies = response.headers['set-cookie'] as unknown as string[];
        expect(cookies).toHaveLength(1);
        expect(cookies[0]).toMatch(
          /^__Host-admin-sid=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; Secure; HttpOnly; SameSite=Strict$/,
        );
        return cookies[0].split(';')[0];
      };

      const pending = browserCookie(
        await post('admin-login')
          .send({ email: `${owner.userId}@${domain}`, password })
          .expect(200, { mfaRequired: true }),
      );
      await read().expect(401);
      const foreign = await post('admin-mfa/totp', adminOrigin)
        .send({ code: codeAt(owner.secret) })
        .expect(403);
      expect(foreign.headers['set-cookie']).toBeUndefined();
      expect(await successCount(owner.userId)).toBe(0);

      const verified = browserCookie(
        await post('admin-mfa/totp')
          .send({ code: codeAt(owner.secret) })
          .expect(200, { mfaRequired: false }),
      );
      expect(verified).not.toBe(pending);
      await read().expect(200, { id: owner.userId, role: 'ADMIN' });
      expect(await successCount(owner.userId)).toBe(1);

      const signedOut = await post('admin-sign-out').expect(204);
      expect(signedOut.headers['set-cookie']).toEqual([
        '__Host-admin-sid=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict',
      ]);
      await read().expect(401);
    } finally {
      selectAdminOrigin(adminOrigin);
      await proxy.close();
    }
  }, 90_000);

  it.runIf(process.env.OVRANTO_ADMIN_MFA_CHROMIUM === '1')(
    'Chromium completes the Admin MFA sign-in form through the HTTPS Next.js proxy',
    async () => {
      const adminHost = 'localhost';
      const proxy = await startAdminNextProxy(adminOrigin, certificate, {
        dnsNames: [adminHost],
        persistedTotpForm: true,
      });
      try {
        const proxyPort = new URL(proxy.origin).port;
        const browserOrigin = `https://${adminHost}:${proxyPort}`;
        const peerOrigin = proxy.origin;
        selectAdminOrigin(browserOrigin);
        const owner = await enrolled();
        const chromium = await launchAdminChromium(proxy.certificate);
        try {
          const context = await chromium.newContext({ locale: 'uk-UA' });
          const page = await context.newPage();
          const peer = await context.newPage();
          expect((await page.goto(browserOrigin + '/sign-in'))?.status()).toBe(200);
          expect((await peer.goto(peerOrigin + '/backend/health/live'))?.status()).toBe(200);
          for (const tab of [page, peer]) {
            expect(await tab.evaluate(() => window.isSecureContext)).toBe(true);
          }

          const submit = page.locator('form button[type="submit"]');
          const passwordInput = page.locator('#admin-password');
          const codeInput = page.getByRole('textbox', { name: 'Код підтвердження' });
          const waitForAuth = (path: string, method: 'GET' | 'POST') =>
            page.waitForResponse(
              (response) =>
                response.url() === browserOrigin + '/backend/v1/auth/' + path &&
                response.request().method() === method,
            );

          const call = (tab: typeof page, path: string, body?: Record<string, string>) =>
            tab.evaluate(
              async ({ path, body }) => {
                const response = await fetch(
                  `/backend/v1/auth/${path}`,
                  body && {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                  },
                );
                return {
                  status: response.status,
                  cacheControl: response.headers.get('cache-control'),
                  data: response.status === 200 ? await response.json() : null,
                };
              },
              { path, body },
            );
          const cookieName = '__Host-admin-sid';
          const cookiesAt = async (origin: string) =>
            (await context.cookies(origin)).filter((cookie) => cookie.name === cookieName);
          const adminCookie = {
            domain: adminHost,
            secure: true,
            httpOnly: true,
            sameSite: 'Strict',
            path: '/',
          };

          const begin = async () => {
            await passwordInput.fill(password);
            const [login] = await Promise.all([waitForAuth('admin-login', 'POST'), submit.click()]);
            expect(login.status()).toBe(200);
            expect(login.headers()['cache-control']).toBe('no-store');
            expect(await login.json()).toEqual({ mfaRequired: true });
            await codeInput.waitFor({ state: 'visible' });
            await passwordInput.waitFor({ state: 'detached' });
            expect(await codeInput.getAttribute('autocomplete')).toBe('one-time-code');
            const pending = await cookiesAt(browserOrigin);
            expect(pending).toHaveLength(1);
            expect(pending[0]).toMatchObject(adminCookie);
            return pending[0];
          };
          const pendingSessions = () =>
            prisma.session.count({ where: { userId: owner.userId, mfa: 'pending' } });

          await page.locator('#admin-email').fill(`${owner.userId}@${domain}`);
          const abandoned = await begin();
          expect(await pendingSessions()).toBe(1);
          expect((await call(page, 'admin-session')).status).toBe(401);

          await codeInput.fill('000000');
          const [restart] = await Promise.all([
            waitForAuth('admin-sign-out', 'POST'),
            page.getByRole('button', { name: 'Почати заново', exact: true }).click(),
          ]);
          expect(restart.status()).toBe(204);
          expect(restart.headers()['cache-control']).toBe('no-store');
          await passwordInput.waitFor({ state: 'visible' });
          await codeInput.waitFor({ state: 'detached' });
          expect(await passwordInput.inputValue()).toBe('');
          expect(page.url()).toBe(browserOrigin + '/sign-in');
          expect(await cookiesAt(browserOrigin)).toHaveLength(0);
          expect(await pendingSessions()).toBe(0);
          expect(await successCount(owner.userId)).toBe(0);

          const pending = await begin();
          expect(pending.value !== abandoned.value).toBe(true);
          expect(await codeInput.inputValue()).toBe('');
          expect(await pendingSessions()).toBe(1);
          expect((await call(page, 'admin-session')).status).toBe(401);
          expect((await call(peer, 'admin-mfa/totp', { code: codeAt(owner.secret) })).status).toBe(
            403,
          );
          expect(await cookiesAt(peerOrigin)).toHaveLength(0);

          await codeInput.fill(differentTotpCode(owner.secret));
          const [invalid] = await Promise.all([
            waitForAuth('admin-mfa/totp', 'POST'),
            submit.click(),
          ]);
          expect(invalid.status()).toBe(401);
          await page
            .getByRole('alert')
            .filter({ hasText: 'Код неправильний або час для входу минув.' })
            .waitFor();
          expect(await codeInput.inputValue()).toBe('');
          expect(page.url()).toBe(browserOrigin + '/sign-in');
          const afterInvalid = await cookiesAt(browserOrigin);
          expect(afterInvalid).toHaveLength(1);
          expect(afterInvalid[0].value === pending.value).toBe(true);
          expect((await call(page, 'admin-session')).status).toBe(401);
          expect(await successCount(owner.userId)).toBe(0);

          await codeInput.fill(codeAt(owner.secret));
          const [confirmation, identity] = await Promise.all([
            waitForAuth('admin-mfa/totp', 'POST'),
            waitForAuth('admin-session', 'GET'),
            submit.click(),
          ]);
          expect(confirmation.status()).toBe(200);
          expect(confirmation.headers()['cache-control']).toBe('no-store');
          expect(await confirmation.json()).toEqual({ mfaRequired: false });
          expect(identity.status()).toBe(200);
          expect(identity.headers()['cache-control']).toBe('no-store');
          expect(await identity.json()).toEqual({ id: owner.userId, role: 'ADMIN' });
          await page.waitForURL(browserOrigin + '/');
          await page
            .getByRole('heading', { name: 'Адміністративна консоль', exact: true })
            .waitFor();
          const verified = await cookiesAt(browserOrigin);
          expect(verified).toHaveLength(1);
          expect(verified[0]).toMatchObject(adminCookie);
          expect(verified[0].value !== pending.value).toBe(true);
          expect(await page.evaluate(() => document.cookie.includes('__Host-admin-sid='))).toBe(
            false,
          );
          expect(await cookiesAt(peerOrigin)).toHaveLength(0);
          expect((await call(peer, 'admin-session')).status).toBe(403);
          const [signedOut] = await Promise.all([
            waitForAuth('admin-sign-out', 'POST'),
            page.getByRole('button', { name: 'Вийти', exact: true }).click(),
          ]);
          expect(signedOut.status()).toBe(204);
          expect(signedOut.headers()['cache-control']).toBe('no-store');
          await page.waitForURL(browserOrigin + '/sign-in');
          await page.getByRole('heading', { name: 'Вхід адміністратора', exact: true }).waitFor();
          expect(await cookiesAt(browserOrigin)).toHaveLength(0);
          expect((await call(page, 'admin-session')).status).toBe(401);
          await page.goto(browserOrigin + '/');
          await page
            .getByRole('heading', { name: 'Адмін-панель недоступна', exact: true })
            .waitFor();
          expect(await successCount(owner.userId)).toBe(1);
        } finally {
          await chromium.close();
        }
      } finally {
        selectAdminOrigin(adminOrigin);
        await proxy.close();
      }
    },
    90_000,
  );

  it('allows only one TOTP step across two concurrent pending tokens', async () => {
    const owner = await enrolled();
    const first = (await service.begin(owner.userId, password))!;
    const second = (await service.begin(owner.userId, password))!;
    const step = Math.floor(Date.now() / 30_000);
    const code = codeAt(owner.secret, step);
    const results = await Promise.all([
      service.complete(first.token, code),
      service.complete(second.token, code),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const loser = results[0] ? second : first;
    expect(await service.complete(loser.token, code)).toBeNull();
    expect(await prisma.session.findUnique({ where: { id: loser.session.id } })).toMatchObject({
      mfa: 'pending',
    });
    expect(
      await prisma.mfaAuthenticator.findUniqueOrThrow({ where: { userId: owner.userId } }),
    ).toMatchObject({ lastUsedStep: step });
    expect(await successCount(owner.userId)).toBe(1);
    const verified = await prisma.session.count({
      where: { userId: owner.userId, mfa: 'verified' },
    });
    expect(verified).toBe(1);
  });

  it('rejects old pending tokens after membership revocation and regrant', async () => {
    const owner = await enrolled();
    const pending = (await service.begin(owner.userId, password))!;
    await prisma.adminMembership.update({
      where: { userId: owner.userId },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedById: grantorId },
    });
    expect(await service.begin(owner.userId, password)).toBeNull();
    expect(await service.complete(pending.token, codeAt(owner.secret))).toBeNull();
    const regrant = await prisma.adminMembership.update({
      where: { userId: owner.userId },
      data: { status: 'ACTIVE', revokedAt: null, revokedById: null },
    });
    expect(regrant.sessionEpoch).not.toBe(owner.membership.sessionEpoch);
    expect(await service.complete(pending.token, codeAt(owner.secret))).toBeNull();
    expect(await successCount(owner.userId)).toBe(0);
  });

  it('rolls back a real TOTP claim and session replacement on late failure', async () => {
    const owner = await enrolled();
    const pending = (await service.begin(owner.userId, password))!;
    const where = { userId: owner.userId };
    const before = await prisma.mfaAuthenticator.findUniqueOrThrow({ where });
    const factors = app.get(PrismaMfaStore);
    const withLockedOwner = factors.withLockedOwner.bind(factors);
    const failure = vi.spyOn(factors, 'withLockedOwner').mockImplementationOnce((userId, work) =>
      withLockedOwner(userId, async (tx, store) => {
        const result = await work(tx, store);
        if (!result) throw new Error('Expected test rotation');
        throw new Error('Test late transaction failure');
      }),
    );
    const code = codeAt(owner.secret);
    try {
      await expect(service.complete(pending.token, code)).rejects.toThrow(
        'Test late transaction failure',
      );
    } finally {
      failure.mockRestore();
    }
    expect(await prisma.mfaAuthenticator.findUniqueOrThrow({ where })).toEqual(before);
    expect(await prisma.session.findUnique({ where: { id: pending.session.id } })).toMatchObject({
      mfa: 'pending',
    });
    expect(await prisma.session.count({ where: { ...where, mfa: 'verified' } })).toBe(0);
    expect(await successCount(owner.userId)).toBe(0);
    expect((await service.complete(pending.token, code))?.session.mfa).toBe('verified');
    expect(await successCount(owner.userId)).toBe(1);
  });
});
