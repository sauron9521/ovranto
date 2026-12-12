import 'reflect-metadata';
import {
  Authenticate,
  AuthenticationModule,
  AuthenticationProvider,
  AuthenticationRegistry,
  CurrentUser,
  Public,
} from '@nestjs/authentication';
import { AuthorizationGuard, AuthorizationService, Can, Policy } from '@nestjs/authorization';
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Injectable,
  Param,
  ParseUUIDPipe,
  UseGuards,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '../api-authorization.module.js';
import {
  AuthorizationDeclarationGuard,
  classifyAuthorizationDeclaration,
} from '../authorization-declaration.guard.js';
import {
  AuthorizeAfterValidation,
  AUTHORIZATION_EXECUTION,
} from '../authorization-execution.decorator.js';
import { CurrentAuthorizationPrincipal } from '../current-authorization-principal.decorator.js';
import type { HttpAuthorizationPrincipal } from '../http-authorization-principal.js';
import { AdminCookieRoute } from '../../auth/admin-cookie-route.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const calls = vi.fn();

@Injectable()
class FixtureAuthentication extends AuthenticationProvider<{
  id: string;
  role: 'ATHLETE' | 'ADMIN';
}> {
  constructor(@Inject(AuthenticationRegistry) registry: AuthenticationRegistry) {
    super();
    registry.registerProvider(this);
  }
  authenticate(context: ExecutionContext) {
    const credential = this.header(context, 'authorization');
    if (credential === 'Bearer fixture') return { user: { id, role: 'ATHLETE' as const } };
    if (credential === 'Bearer legacy') return { user: { id, role: 'ADMIN' as const } };
    return null;
  }
}

@Policy()
class FixturePolicy {
  read(principal: HttpAuthorizationPrincipal | null) {
    calls('strict');
    return principal?.realm === 'ordinary';
  }
  owner(principal: { id: string } | null) {
    calls('owner');
    return principal?.id === id;
  }
}

@Controller('declaration-test')
class FixtureController {
  constructor(private readonly authorization: AuthorizationService) {}

  @Get('local')
  @UseGuards(AuthorizationGuard)
  @Can(FixturePolicy, 'read')
  local() {
    return { ok: true };
  }

  @Get('deferred/:resource')
  @AuthorizeAfterValidation('ordinary-strict')
  async deferred(
    @Param('resource', new ParseUUIDPipe()) resource: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    if (resource !== id) throw new BadRequestException('Fixture resource mismatch');
    await this.authorization.authorize(FixturePolicy, 'read', principal);
    return { ok: true };
  }

  @Get('owner')
  @AuthorizeAfterValidation('ordinary-owner')
  async owner(@CurrentUser('id') userId: string) {
    await this.authorization.authorize(FixturePolicy, 'owner', Object.freeze({ id: userId }));
    return { ok: true };
  }

  @Get('public')
  @Public()
  publicRoute() {
    return { ok: true };
  }

  @Get('optional')
  @Authenticate({ optional: true })
  @Can.Anyone()
  optional(@CurrentUser() user: unknown) {
    return { authenticated: Boolean(user) };
  }

  @Get('undeclared')
  undeclared() {
    return { ok: true };
  }
}

describe('candidate declaration gate — isolated Nest HTTP rehearsal', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AuthenticationModule.forRoot(), ApiAuthorizationModule],
      controllers: [FixtureController],
      providers: [FixtureAuthentication, FixturePolicy, AuthorizationDeclarationGuard],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalGuards(module.get(AuthorizationDeclarationGuard));
    await app.init();
  });
  afterAll(async () => app?.close());

  it('fails closed on an authenticated undeclared handler and keeps public/optional semantics', async () => {
    const http = request(app.getHttpServer());
    await http
      .get('/declaration-test/undeclared')
      .set('Authorization', 'Bearer fixture')
      .expect(403);
    await http.get('/declaration-test/public').expect(200);
    await http.get('/declaration-test/optional').expect(200, { authenticated: false });
    await http
      .get('/declaration-test/optional')
      .set('Authorization', 'Bearer fixture')
      .expect(200, { authenticated: true });
    await http.get('/declaration-test/local').expect(401);
  });

  it('does not duplicate the existing local policy or run deferred authorization before validation', async () => {
    calls.mockClear();
    const http = request(app.getHttpServer());
    await http.get('/declaration-test/local').set('Authorization', 'Bearer fixture').expect(200);
    expect(calls.mock.calls).toEqual([['strict']]);
    calls.mockClear();
    await http
      .get('/declaration-test/deferred/invalid')
      .set('Authorization', 'Bearer fixture')
      .expect(400);
    expect(calls).not.toHaveBeenCalled();
    await http
      .get('/declaration-test/deferred/' + id)
      .set('Authorization', 'Bearer fixture')
      .expect(200);
    expect(calls.mock.calls).toEqual([['strict']]);
  });

  it('preserves distinct legacy owner and strict principal behavior', async () => {
    calls.mockClear();
    const http = request(app.getHttpServer());
    await http.get('/declaration-test/owner').set('Authorization', 'Bearer legacy').expect(200);
    expect(calls.mock.calls).toEqual([['owner']]);
    await http.get('/declaration-test/local').set('Authorization', 'Bearer legacy').expect(403);
    expect(calls.mock.calls).toEqual([['owner']]);
  });
});

describe('declaration structural rejection', () => {
  it('rejects missing, conflicting, invalid and class-wide declarations', () => {
    class Example {}
    const action = () => undefined;
    expect(classifyAuthorizationDeclaration(Example, action)).toBeNull();
    Reflect.defineMetadata(AUTHORIZATION_EXECUTION, 'unknown', action);
    expect(classifyAuthorizationDeclaration(Example, action)).toBeNull();
    Reflect.defineMetadata(AUTHORIZATION_EXECUTION, 'ordinary-owner', action);
    expect(classifyAuthorizationDeclaration(Example, action)).toBe('ordinary-owner');
    Reflect.defineMetadata('authorization:can-anyone', true, action);
    expect(classifyAuthorizationDeclaration(Example, action)).toBeNull();
    @Can.Anyone()
    class Open {}
    Reflect.deleteMetadata('authorization:can-anyone', action);
    expect(classifyAuthorizationDeclaration(Open, action)).toBeNull();
  });

  it('rejects Admin realm mismatches and a policy declaration without its local guard', () => {
    @AdminCookieRoute()
    class AdminFixture {}
    const action = () => undefined;
    Reflect.defineMetadata(AUTHORIZATION_EXECUTION, 'ordinary-owner', action);
    expect(classifyAuthorizationDeclaration(AdminFixture, action)).toBeNull();
    Reflect.defineMetadata(AUTHORIZATION_EXECUTION, 'admin', action);
    expect(classifyAuthorizationDeclaration(AdminFixture, action)).toBe('admin');
    Reflect.deleteMetadata(AUTHORIZATION_EXECUTION, action);
    Reflect.defineMetadata(
      'authorization:can',
      [{ policy: FixturePolicy, ability: 'read' }],
      action,
    );
    expect(classifyAuthorizationDeclaration(AdminFixture, action)).toBeNull();
  });
});
