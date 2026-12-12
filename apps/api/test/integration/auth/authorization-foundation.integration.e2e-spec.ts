import { randomUUID } from 'node:crypto';

import { Authenticate, SessionService, TokenService } from '@nestjs/authentication';
import { AuthorizationGuard, Can, Policy } from '@nestjs/authorization';
import {
  Controller,
  Get,
  StandardSchemaValidationPipe,
  UseGuards,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { enableUriVersioning } from '#common/http/uri-versioning';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { AccountOwnerAuthorizationPolicy } from '#interfaces/shared/accounts/policies/account-owner-authorization.policy';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { AdminDashboardAuthorizationPolicy } from '#interfaces/admin/dashboard/policies/admin-dashboard-authorization.policy';
import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { AdminCookieAuthService } from '../../../src/core/authentication/services/admin-cookie-auth.service.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

@Policy()
class RealmFixturePolicy {
  ordinary(principal: HttpAuthorizationPrincipal | null) {
    return principal?.realm === 'ordinary';
  }

  console(principal: HttpAuthorizationPrincipal | null) {
    return (
      principal?.realm === 'admin' &&
      hasAdminPermission(principal.role, 'admin.console.read', principal.id)
    );
  }
}

// Test-only routes, never registered in production.
@Controller('authorization-foundation-test/admin')
@AdminCookieRoute()
@Authenticate({ providers: [AdminSessionCookieProvider] })
@UseGuards(AdminOriginGuard, AdminSessionPurposeGuard, AuthorizationGuard)
class AdminFixtureController {
  @Get('metrics')
  @Can(AdminDashboardAuthorizationPolicy, 'readMetrics')
  metrics() {
    return { allowed: true };
  }

  @Get()
  @Can(RealmFixturePolicy, 'console')
  read() {
    return { allowed: true };
  }
}

@Controller('authorization-foundation-test/ordinary')
@UseGuards(AuthorizationGuard)
class OrdinaryFixtureController {
  @Get()
  @Can(RealmFixturePolicy, 'ordinary')
  read() {
    return { allowed: true };
  }
}

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('AUTHZ03/09 foundation parity (actual AppModule + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId = '';
  let adminId = '';
  let cookie = '';
  let bearer = '';
  const suffix = randomUUID();
  const gate = new AuthorizationDeclarationGuard();
  const gateChecks = vi.spyOn(gate, 'canActivate');

  beforeAll(async () => {
    useTestDatabase();
    const database = new URL(process.env.TEST_DATABASE_URL!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname)) {
      throw new Error('AUTHZ03 requires loopback disposable PostgreSQL');
    }
    const { AppModule } = await import('../../../src/app.module.js');
    const module = await Test.createTestingModule({
      imports: [AppModule, ApiAuthorizationModule],
      controllers: [OrdinaryFixtureController, AdminFixtureController],
      providers: [RealmFixturePolicy, AdminDashboardAuthorizationPolicy],
    })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication({ logger: false });
    // Test-only registration; production AppModule and vendor options stay unchanged.
    if (candidate) app.useGlobalGuards(gate);
    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    const ordinary = await prisma.user.create({
      data: {
        email: 'authz-foundation-' + suffix + '@example.test',
        passwordHash: 'fixture-only',
        role: 'ATHLETE',
      },
      select: { id: true },
    });
    userId = ordinary.id;
    cookie = (await app.get(SessionService).create(userId)).cookie.split(';')[0]!;
    bearer = 'Bearer ' + (await app.get(TokenService).issue(userId)).accessToken;
  }, 30_000);

  afterAll(async () => {
    try {
      for (const id of [userId, adminId]) {
        if (!id || !prisma) continue;
        await app.get(TokenService).revokeAll(id);
        await app.get(SessionService).revokeAll(id);
        await prisma.user.deleteMany({ where: { id } });
      }
    } finally {
      await app?.close();
    }
  }, 30_000);

  it('preserves real public, optional and account-read behavior, validation order and single policy execution', async () => {
    const http = request(app.getHttpServer());
    await http.get('/health/live').expect(200, { status: 'ok' });
    const ownerPolicy = vi.spyOn(
      app.get(AccountOwnerAuthorizationPolicy),
      'requireAccessOwnResource',
    );
    try {
      for (const prefix of ['', '/v1']) {
        await http.get(prefix + '/exercises/muscle-groups').expect(200);
        await http
          .get(prefix + '/exercises/muscle-groups')
          .set('Cookie', cookie)
          .expect(200);
        await http
          .get(prefix + '/users/me')
          .expect('Cache-Control', 'no-store')
          .expect(401);
        for (const [header, value] of [
          ['Cookie', cookie],
          ['Authorization', bearer],
        ] as const) {
          gateChecks.mockClear();
          ownerPolicy.mockClear();
          const profile = await http
            .get(prefix + '/users/me')
            .set(header, value)
            .expect('Cache-Control', 'no-store')
            .expect(200);
          expect(profile.body.id).toBe(userId);
          expect(ownerPolicy).toHaveBeenCalledTimes(1);
          expect(gateChecks).toHaveBeenCalledTimes(candidate ? 1 : 0);
        }
        const invalid = await http
          .get(prefix + '/workout-analytics/exercises/not-a-uuid')
          .set('Cookie', cookie)
          .expect('Cache-Control', 'no-store')
          .expect(400);
        expect(invalid.body).toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
        expect(invalid.headers['x-request-id']).toBe(invalid.body.requestId);
        const settingsConflict = await http
          .get(prefix + '/users/me/notification-settings')
          .set('Cookie', cookie)
          .set('x-notification-owner', randomUUID())
          .expect('Cache-Control', 'no-store')
          .expect(409);
        expect(settingsConflict.body).toMatchObject({
          statusCode: 409,
          code: 'CONFLICT',
          message: 'Notification account changed',
        });
        expect(settingsConflict.headers['x-request-id']).toBe(settingsConflict.body.requestId);
      }
    } finally {
      ownerPolicy.mockRestore();
    }
  }, 30_000);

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
    await http.get('/authorization-foundation-test/admin').set('Cookie', adminCookie).expect(200);
    await http.get('/authorization-foundation-test/ordinary').set('Cookie', cookie).expect(200);
    await http
      .get('/authorization-foundation-test/ordinary')
      .set('Authorization', bearer)
      .expect(200);
    // An authenticated ordinary ADMIN must be forbidden, not anonymous.
    await http
      .get('/authorization-foundation-test/ordinary')
      .set('Authorization', adminToken)
      .expect(403);
    await http
      .get('/authorization-foundation-test/ordinary')
      .set('Cookie', adminCookie)
      .expect(401);
    await http
      .get('/authorization-foundation-test/admin')
      .set('Cookie', ordinaryAdmin.cookie.split(';')[0]!)
      .expect(401);
    await http
      .get('/authorization-foundation-test/admin')
      .set('Authorization', adminToken)
      .expect(401);
    await http.get('/authorization-foundation-test/admin').set('Cookie', cookie).expect(401);
    await http.get('/authorization-foundation-test/admin').expect(401);
    await http
      .get('/authorization-foundation-test/admin')
      .set('Cookie', adminCookie)
      .set('Origin', 'https://foreign.invalid')
      .expect(403);
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    const metrics = '/authorization-foundation-test/admin/metrics';
    try {
      config.set('SUPERADMIN_USER_IDS', '');
      await http.get(metrics).set('Cookie', adminCookie).expect(403);
      config.set('SUPERADMIN_USER_IDS', adminId);
      await http.get(metrics).set('Cookie', adminCookie).expect(200);
      await http.get(metrics).set('Authorization', adminToken).expect(401);
      await http.get(metrics).set('Cookie', ordinaryAdmin.cookie.split(';')[0]!).expect(401);
      config.set('SUPERADMIN_USER_IDS', adminId + ',invalid');
      await http.get(metrics).set('Cookie', adminCookie).expect(403);
    } finally {
      config.set('SUPERADMIN_USER_IDS', previous);
    }
    await sessions.revoke(issued.session.id, { userId: adminId });
    await http.get('/authorization-foundation-test/admin').set('Cookie', adminCookie).expect(401);
  });

  it('preserves realm and operator denial across all 24 live Admin business operations', async () => {
    const admin = await prisma.user.create({
      data: {
        email: 'authz-admin-matrix-' + suffix + '@example.test',
        passwordHash: 'fixture-hash',
        role: 'ADMIN',
      },
      select: { id: true },
    });
    const sessions = app.get(AdminCookieAuthService).sessions;
    const config = app.get(ConfigService);
    const previous = config.get('SUPERADMIN_USER_IDS');
    try {
      const issued = await sessions.create(admin.id, { metadata: { purpose: 'admin' } });
      const adminCookie = issued.cookie.split(';')[0]!;
      const ordinaryAdmin = (await app.get(SessionService).create(admin.id)).cookie.split(';')[0]!;
      const adminToken = 'Bearer ' + (await app.get(TokenService).issue(admin.id)).accessToken;
      const missing = randomUUID();
      const http = request(app.getHttpServer());
      const operations = [
        ['get', '/admin/dashboard/metrics', 200],
        ['get', '/admin/users', 200],
        ['get', '/admin/users/' + userId, 200],
        ['get', '/admin/trainer-applications', 200],
        ['get', '/admin/notifications', 200],
        ['get', '/admin/notifications/unread-count', 200],
        ['get', '/admin/notifications/' + missing, 404],
        ['patch', '/admin/notifications/' + missing + '/read', null],
        ['post', '/admin/notifications/read-all', null],
        ['post', '/admin/trainer-applications/' + missing + '/approve', null],
        ['post', '/admin/trainer-applications/' + missing + '/reject', null],
        ['post', '/admin/trainer-applications/' + missing + '/revoke', null],
      ] as const;
      const call = (method: 'get' | 'post' | 'patch', path: string) => {
        const req = http[method](path);
        return method === 'post' && path.includes('/trainer-applications/')
          ? req.send({ reason: 'Verified qualifications' })
          : req;
      };

      config.set('SUPERADMIN_USER_IDS', admin.id);
      // Both existing URI forms and all business operations must keep their
      // dedicated Admin realm. Denied writes use a missing resource or no body.
      for (const prefix of ['', '/v1']) {
        for (const [method, path, allowedRead] of operations) {
          const uri = prefix + path;
          await call(method, uri).expect('Cache-Control', 'no-store').expect(401);
          await call(method, uri).set('Cookie', cookie).expect(401);
          await call(method, uri).set('Cookie', ordinaryAdmin).expect(401);
          await call(method, uri).set('Authorization', adminToken).expect(401);
          if (allowedRead !== null) {
            await call(method, uri).set('Cookie', adminCookie).expect(allowedRead);
          }
        }
      }

      config.set('SUPERADMIN_USER_IDS', '');
      for (const prefix of ['', '/v1']) {
        // Console eligibility remains distinct from elevated business rights.
        await http
          .get(prefix + '/auth/admin-session')
          .set('Cookie', adminCookie)
          .expect(200, { id: admin.id, role: 'ADMIN' });
        for (const [method, path] of operations) {
          const denied = await call(method, prefix + path)
            .set('Cookie', adminCookie)
            .expect('Cache-Control', 'no-store')
            .expect(403);
          expect(denied.body).toMatchObject({
            statusCode: 403,
            code: 'FORBIDDEN',
            message: 'Insufficient administrative permissions',
          });
          expect(denied.headers['x-request-id']).toBe(denied.body.requestId);
        }
      }
      config.set('SUPERADMIN_USER_IDS', admin.id);
      await sessions.revoke(issued.session.id, { userId: admin.id });
      for (const prefix of ['', '/v1']) {
        for (const [method, path] of operations) {
          await call(method, prefix + path)
            .set('Cookie', adminCookie)
            .expect(401);
        }
      }
    } finally {
      config.set('SUPERADMIN_USER_IDS', previous);
      await sessions.revokeAll(admin.id);
      await app.get(TokenService).revokeAll(admin.id);
      await app.get(SessionService).revokeAll(admin.id);
      await prisma.user.deleteMany({ where: { id: admin.id } });
    }
  }, 60_000);
});
