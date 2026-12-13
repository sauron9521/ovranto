import 'reflect-metadata';

import {
  Authenticate,
  AuthenticationModule,
  AuthenticationRegistry,
  SessionService,
  TokenService,
} from '@nestjs/authentication';
import {
  AuthorizationEvents,
  AuthorizationGuard,
  AuthorizationModule,
  AuthorizationService,
  Can,
  Policy,
} from '@nestjs/authorization';
import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Req,
  UseGuards,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { ApiExceptionFilter } from '#common/filters/api-exception.filter';
import {
  UsersAuthFacade,
  deriveAccountCapabilities,
  type AccountCapabilitySnapshot,
  type UserResponse,
} from '#core/accounts/public-api';
import { JwtAuth } from '../providers/jwt-auth.provider.js';
import { SessionAuth } from '../providers/session-auth.provider.js';

// Test-only projection. Never infer the Admin realm from a role or caller input.
type Principal = Pick<UserResponse, 'id' | 'role'>;

function project(user: unknown): Principal | null {
  if (!user || typeof user !== 'object') return null;
  const { id, role } = user as Partial<Principal>;
  if (typeof id !== 'string' || !id || !['ATHLETE', 'TRAINER', 'ADMIN'].includes(role ?? ''))
    return null;
  return { id, role: role! };
}

const records = new Map<string, AccountCapabilitySnapshot>();
const users = {
  async findUserById(id: string): Promise<UserResponse | null> {
    const row = records.get(id);
    if (!row) return null;
    return {
      id,
      role: row.role,
      email: id + '@example.invalid',
      emailVerified: true,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
  },
  async findUserForJwtAuth(id: string) {
    return this.findUserById(id);
  },
};

@Policy()
class CurrentCapabilityPolicy {
  athlete(user: Principal | null) {
    const row = user && records.get(user.id);
    return !!row && deriveAccountCapabilities(row).athlete;
  }

  trainer(user: Principal | null) {
    const row = user && records.get(user.id);
    return !!row && deriveAccountCapabilities(row).trainer;
  }
}

@Controller('principal-poc')
class PrincipalController {
  constructor(@Inject(AuthorizationService) private readonly authorization: AuthorizationService) {}

  @Get('athlete')
  @UseGuards(AuthorizationGuard)
  @Can(CurrentCapabilityPolicy, 'athlete')
  athlete() {
    return { allowed: true };
  }

  @Get('trainer')
  @UseGuards(AuthorizationGuard)
  @Can(CurrentCapabilityPolicy, 'trainer')
  trainer() {
    return { allowed: true };
  }

  @Get('optional')
  @Authenticate({ optional: true })
  @UseGuards(AuthorizationGuard)
  @Can(CurrentCapabilityPolicy, 'athlete')
  optional() {
    return { allowed: true };
  }

  @Get('service')
  async service(@Req() req: Request & { user?: unknown }) {
    await this.authorization.authorize(CurrentCapabilityPolicy, 'trainer', project(req.user));
    return { allowed: true };
  }

  @Get('admin-purpose')
  @UseGuards(AdminSessionPurposeGuard, AuthorizationGuard)
  @Can.Anyone()
  adminPurpose() {
    return { allowed: true };
  }

  @Get('missing')
  missing() {
    throw new NotFoundException('Resource not found');
  }
}

describe('AUTHZ02 actual ordinary providers and existing error filter (in-memory fixture)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthenticationModule.forRoot({
          session: {},
          accessToken: {
            key: 'test-only-key-do-not-use-in-production-1234567890',
            issuer: 'authz-poc',
            audience: 'mobile-app',
            ttl: '15m',
          },
          refreshToken: false,
        }),
        AuthorizationModule.forRoot({
          globalGuard: false,
          getUser: (context: ExecutionContext) => project(context.switchToHttp().getRequest().user),
        }),
      ],
      controllers: [PrincipalController],
      providers: [
        { provide: UsersAuthFacade, useValue: users },
        {
          provide: SessionAuth,
          inject: [UsersAuthFacade, AuthenticationRegistry],
          useFactory: (facade: UsersAuthFacade, registry: AuthenticationRegistry) =>
            new SessionAuth(facade, registry),
        },
        {
          provide: JwtAuth,
          inject: [UsersAuthFacade, AuthenticationRegistry],
          useFactory: (facade: UsersAuthFacade, registry: AuthenticationRegistry) =>
            new JwtAuth(facade, registry),
        },
        CurrentCapabilityPolicy,
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
  });

  beforeEach(() => {
    records.clear();
    records.set('athlete', { role: 'ATHLETE', trainerProfile: null });
    records.set('trainer', { role: 'ATHLETE', trainerProfile: { isActive: true } });
    records.set('legacy', { role: 'TRAINER', trainerProfile: null });
    records.set('admin', { role: 'ADMIN', trainerProfile: null });
  });

  afterAll(async () => {
    await app?.close();
  });

  async function bearer(id: string) {
    const result = await app.get(TokenService).issue(id, { claims: { role: 'ADMIN' } });
    return 'Bearer ' + result.accessToken;
  }

  async function cookie(id: string, metadata?: Record<string, unknown>) {
    return app.get(SessionService).create(id, { metadata });
  }

  it('authenticates a real signed bearer and ignores a conflicting token role claim', async () => {
    const token = await bearer('athlete');
    await request(app.getHttpServer())
      .get('/principal-poc/athlete')
      .set('Authorization', token)
      .expect(200);
    await request(app.getHttpServer())
      .get('/principal-poc/trainer')
      .set('Authorization', token)
      .expect(403);
  });

  it('authenticates a real session cookie and rejects its revocation', async () => {
    const session = await cookie('athlete');
    const header = session.cookie.split(';')[0]!;
    await request(app.getHttpServer())
      .get('/principal-poc/athlete')
      .set('Cookie', header)
      .expect(200);
    await app.get(SessionService).revoke(session.session.id, { userId: 'athlete' });
    await request(app.getHttpServer())
      .get('/principal-poc/athlete')
      .set('Cookie', header)
      .expect(401);
  });

  it('rejects an Admin-purpose cookie at the real ordinary provider', async () => {
    const session = await cookie('admin', { purpose: 'admin' });
    await request(app.getHttpServer())
      .get('/principal-poc/athlete')
      .set('Cookie', session.cookie.split(';')[0]!)
      .expect(401);
  });

  it('retains dual capability and legacy trainer behavior, then observes revoked trainer access', async () => {
    const token = await bearer('trainer');
    const legacy = await bearer('legacy');
    for (const credential of [token, legacy]) {
      await request(app.getHttpServer())
        .get('/principal-poc/athlete')
        .set('Authorization', credential)
        .expect(200);
      await request(app.getHttpServer())
        .get('/principal-poc/trainer')
        .set('Authorization', credential)
        .expect(200);
    }
    records.set('trainer', { role: 'ATHLETE', trainerProfile: { isActive: false } });
    records.set('legacy', { role: 'TRAINER', trainerProfile: { isActive: false } });
    for (const credential of [token, legacy]) {
      await request(app.getHttpServer())
        .get('/principal-poc/trainer')
        .set('Authorization', credential)
        .expect(403);
      await request(app.getHttpServer())
        .get('/principal-poc/athlete')
        .set('Authorization', credential)
        .expect(200);
    }
  });

  it('rejects a deleted account despite a valid bearer and denies ordinary access to Admin', async () => {
    const token = await bearer('athlete');
    const admin = await bearer('admin');
    records.delete('athlete');
    await request(app.getHttpServer())
      .get('/principal-poc/athlete')
      .set('Authorization', token)
      .expect(401);
    await request(app.getHttpServer())
      .get('/principal-poc/athlete')
      .set('Authorization', admin)
      .expect(403);
  });

  it('preserves the real API error envelope for guard and service denials', async () => {
    const token = await bearer('athlete');
    for (const path of ['trainer', 'service', 'missing']) {
      const status = path === 'missing' ? 404 : 403;
      const response = await request(app.getHttpServer())
        .get('/principal-poc/' + path)
        .set('Authorization', token)
        .expect(status);
      expect(response.body).toMatchObject({
        statusCode: status,
        code: status === 403 ? 'FORBIDDEN' : 'NOT_FOUND',
        requestId: expect.any(String),
        timestamp: expect.any(String),
      });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['x-request-id']).toBe(response.body.requestId);
    }
    const response = await request(app.getHttpServer()).get('/principal-poc/athlete').expect(401);
    expect(response.body).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });

  it('does not infer Admin session authority from an ADMIN bearer or ordinary cookie', async () => {
    const token = await bearer('admin');
    const session = await cookie('admin');
    await request(app.getHttpServer())
      .get('/principal-poc/admin-purpose')
      .set('Authorization', token)
      .expect(403);
    await request(app.getHttpServer())
      .get('/principal-poc/admin-purpose')
      .set('Cookie', session.cookie.split(';')[0]!)
      .expect(403);
  });

  it('rejects invalid bearer credentials even on optional authentication', async () => {
    await request(app.getHttpServer())
      .get('/principal-poc/optional')
      .set('Authorization', 'Bearer invalid-token')
      .expect(401);
  });

  it('keeps denial events limited to the projected principal for both guard and service checks', async () => {
    const events: unknown[] = [];
    const subscription = app
      .get(AuthorizationEvents)
      .events$.subscribe((event) => events.push(event));
    try {
      const token = await bearer('athlete');
      for (const path of ['trainer', 'service'])
        await request(app.getHttpServer())
          .get('/principal-poc/' + path)
          .set('Authorization', token)
          .expect(403);
      expect(events).toHaveLength(2);
      for (const event of events) {
        expect(event).toMatchObject({
          type: 'denied',
          reason: 'forbidden',
          user: { id: 'athlete', role: 'ATHLETE' },
        });
        expect(JSON.stringify(event)).not.toContain('@example.invalid');
        expect(JSON.stringify(event)).not.toContain(token);
      }
    } finally {
      subscription.unsubscribe();
    }
  });
});
