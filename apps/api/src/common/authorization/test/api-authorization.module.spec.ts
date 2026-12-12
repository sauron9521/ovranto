import 'reflect-metadata';

import {
  AuthenticationModule,
  AuthenticationProvider,
  AuthenticationRegistry,
  JwtBearerProvider,
  TokenService,
  type JwtClaims,
  Public,
} from '@nestjs/authentication';
import { AuthorizationGuard, AuthorizationService, Can, Policy } from '@nestjs/authorization';
import {
  Controller,
  Get,
  Inject,
  Injectable,
  UseGuards,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AdminCookieRoute } from '../../auth/admin-cookie-route.js';
import { ApiAuthorizationModule } from '../api-authorization.module.js';
import {
  readOrdinaryAuthorizationPrincipal,
  readOrdinaryAccountAuthorizationPrincipal,
  resolveHttpAuthorizationPrincipal,
  type OrdinaryAuthorizationPrincipal,
} from '../http-authorization-principal.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const user = { id, role: 'ATHLETE', email: 'private@example.invalid' };

class OrdinaryController {}
@AdminCookieRoute()
class PrivilegedController {}

function context(
  state: unknown,
  controller = OrdinaryController,
  transport = 'http',
): ExecutionContext {
  return {
    getType: () => transport,
    getClass: () => controller,
    getHandler: () => function handler() {},
    switchToHttp: () => ({ getRequest: () => state }),
  } as unknown as ExecutionContext;
}

describe('ordinary authorization principal', () => {
  it('projects immutable identity only and accepts both ordinary legacy roles', () => {
    for (const role of ['ATHLETE', 'TRAINER']) {
      const state = { user: { ...user, role, passwordHash: 'synthetic', permissions: ['*'] } };
      const principal = readOrdinaryAuthorizationPrincipal(context(state));
      expect(principal).toEqual({ id, realm: 'ordinary', role });
      expect(Object.isFrozen(principal)).toBe(true);
    }
  });

  it.each([
    null,
    undefined,
    {},
    { id: 'invalid', role: 'ATHLETE' },
    { id, role: 'ADMIN' },
    { id, role: 'UNKNOWN' },
  ])('rejects malformed or privileged identity %j', (identity) =>
    expect(readOrdinaryAuthorizationPrincipal(context({ user: identity }))).toBeNull(),
  );

  it('rejects a privileged route even with an ordinary authenticated user', () => {
    expect(readOrdinaryAuthorizationPrincipal(context({ user }, PrivilegedController))).toBeNull();
  });

  it('rejects Admin-purpose, mismatched and unfinished sessions', () => {
    for (const session of [
      { userId: id, metadata: { purpose: 'admin' } },
      { userId: 'other' },
      { userId: id, mfa: 'pending' },
      { userId: id, mfa: 'unknown' },
      {},
    ]) {
      expect(readOrdinaryAuthorizationPrincipal(context({ user, session }))).toBeNull();
    }
    expect(
      readOrdinaryAuthorizationPrincipal(
        context({ user, session: { userId: id, mfa: 'verified' } }),
      ),
    ).toEqual({ id, realm: 'ordinary', role: 'ATHLETE' });
  });

  it('accepts verified JWT claims without treating them as cookie records', () => {
    const claims = { sub: id, iat: 1700000000, exp: 1700000900, role: 'ADMIN' };
    expect(readOrdinaryAuthorizationPrincipal(context({ user, session: claims }))).toEqual({
      id,
      realm: 'ordinary',
      role: 'ATHLETE',
    });
    for (const session of [
      { ...claims, sub: 'other' },
      { ...claims, userId: id },
      { ...claims, userId: 'other' },
      { ...claims, metadata: { purpose: 'admin' } },
      { ...claims, mfa: 'pending' },
      { ...claims, iat: undefined },
      { ...claims, exp: '1700000900' },
      { sub: id },
      'invalid',
      [],
    ]) {
      expect(readOrdinaryAuthorizationPrincipal(context({ user, session }))).toBeNull();
    }
  });

  it('classifies legacy ordinary ADMIN accounts separately without widening strict policy admission', () => {
    const legacy = { ...user, role: 'ADMIN' };
    for (const session of [
      undefined,
      { userId: id },
      { sub: id, iat: 1700000000, exp: 1700000900 },
    ]) {
      const ctx = context({ user: legacy, session });
      const principal = readOrdinaryAccountAuthorizationPrincipal(ctx);
      expect(principal).toEqual({ id, realm: 'ordinary-legacy-admin', role: 'ADMIN' });
      expect(Object.isFrozen(principal)).toBe(true);
      expect(readOrdinaryAuthorizationPrincipal(ctx)).toBeNull();
      expect(() => resolveHttpAuthorizationPrincipal(ctx)).toThrow('Insufficient permissions');
    }
    for (const session of [
      { userId: id, metadata: { purpose: 'admin' } },
      { userId: 'other' },
      { userId: id, mfa: 'pending' },
      { sub: 'other', iat: 1700000000, exp: 1700000900 },
      {},
    ]) {
      expect(
        readOrdinaryAccountAuthorizationPrincipal(context({ user: legacy, session })),
      ).toBeNull();
    }
    expect(
      readOrdinaryAccountAuthorizationPrincipal(context({ user: legacy }, PrivilegedController)),
    ).toBeNull();
    expect(
      readOrdinaryAccountAuthorizationPrincipal(
        context({ user: legacy }, OrdinaryController, 'rpc'),
      ),
    ).toBeNull();
  });

  it('distinguishes absent identity from a rejected authenticated identity', () => {
    expect(resolveHttpAuthorizationPrincipal(context({ user: null }))).toBeNull();
    for (const state of [
      { user: { id, role: 'ADMIN' } },
      { user: { id: 'invalid', role: 'ATHLETE' } },
      { user, session: { userId: 'other' } },
    ]) {
      expect(() => resolveHttpAuthorizationPrincipal(context(state))).toThrow(
        'Insufficient permissions',
      );
    }
    expect(() =>
      resolveHttpAuthorizationPrincipal(context({ user }, PrivilegedController)),
    ).toThrow('Insufficient permissions');
    expect(() =>
      resolveHttpAuthorizationPrincipal(context({ user }, OrdinaryController, 'rpc')),
    ).toThrow('Unsupported authorization context');
  });

  it('never treats request body/header identity or unsupported transports as a principal', () => {
    expect(readOrdinaryAuthorizationPrincipal(context({ body: user, headers: user }))).toBeNull();
    expect(
      readOrdinaryAuthorizationPrincipal(context({ user }, OrdinaryController, 'rpc')),
    ).toBeNull();
  });
});

@Injectable()
class FixtureAuthentication extends AuthenticationProvider<typeof user> {
  constructor(@Inject(AuthenticationRegistry) registry: AuthenticationRegistry) {
    super();
    registry.registerProvider(this);
  }
  authenticate(context: ExecutionContext) {
    const credential = this.header(context, 'authorization');
    if (credential === 'Bearer fixture') return { user };
    if (credential === 'Bearer wrong-realm') return { user: { ...user, role: 'ADMIN' } };
    return null;
  }
}

@Policy()
class FixturePolicy {
  read(principal: OrdinaryAuthorizationPrincipal | null) {
    return principal?.realm === 'ordinary' && principal.id === id;
  }
}

@Controller('authorization-foundation')
class FixtureController {
  @Get('selected')
  @UseGuards(AuthorizationGuard)
  @Can(FixturePolicy, 'read')
  selected() {
    return { ok: true };
  }

  @Get('legacy')
  legacy() {
    return { ok: true };
  }

  @Get('public')
  @Public()
  publicRoute() {
    return { ok: true };
  }

  @Get('undeclared')
  @UseGuards(AuthorizationGuard)
  undeclared() {
    return { ok: true };
  }
}

describe('ApiAuthorizationModule opt-in composition', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AuthenticationModule.forRoot(), ApiAuthorizationModule],
      controllers: [FixtureController],
      providers: [FixtureAuthentication, FixturePolicy],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
  });
  afterAll(async () => app?.close());

  it('exports service and enforces only opted-in policy guards', async () => {
    expect(app.get(AuthorizationService)).toBeInstanceOf(AuthorizationService);
    const http = request(app.getHttpServer());
    await http
      .get('/authorization-foundation/selected')
      .set('Authorization', 'Bearer fixture')
      .expect(200);
    await http.get('/authorization-foundation/selected').expect(401);
    await http
      .get('/authorization-foundation/selected')
      .set('Authorization', 'Bearer wrong-realm')
      .expect(403);
    await http
      .get('/authorization-foundation/legacy')
      .set('Authorization', 'Bearer wrong-realm')
      .expect(200);
    await http
      .get('/authorization-foundation/legacy')
      .set('Authorization', 'Bearer fixture')
      .expect(200);
    await http.get('/authorization-foundation/legacy').expect(401);
    await http.get('/authorization-foundation/public').expect(200);
    await http
      .get('/authorization-foundation/undeclared')
      .set('Authorization', 'Bearer fixture')
      .expect(403);
  });
});

@Injectable()
class RealJwtFixture extends JwtBearerProvider<typeof user> {
  constructor(@Inject(AuthenticationRegistry) registry: AuthenticationRegistry) {
    super();
    registry.registerProvider(this);
  }

  validate(claims: JwtClaims) {
    return claims.sub === id ? user : null;
  }
}

describe('ApiAuthorizationModule verified JWT regression', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthenticationModule.forRoot({
          accessToken: {
            key: 'test-only-key-do-not-use-in-production-1234567890',
            issuer: 'authz-foundation-test',
            audience: 'mobile-app',
            ttl: '15m',
          },
          refreshToken: false,
        }),
        ApiAuthorizationModule,
      ],
      controllers: [FixtureController],
      providers: [RealJwtFixture, FixturePolicy],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => app?.close());

  it('accepts a real signed bearer with the actual provider session shape', async () => {
    const token = await app.get(TokenService).issue(id, { claims: { role: 'ADMIN' } });
    const http = request(app.getHttpServer());
    await http
      .get('/authorization-foundation/selected')
      .set('Authorization', 'Bearer ' + token.accessToken)
      .expect(200);
    await http
      .get('/authorization-foundation/selected')
      .set('Authorization', 'Bearer invalid-token')
      .expect(401);
    await http.get('/authorization-foundation/selected').expect(401);
  });
});
