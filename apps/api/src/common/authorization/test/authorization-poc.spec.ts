import 'reflect-metadata';

import {
  Authenticate,
  AuthenticationGuard,
  AuthenticationModule,
  AuthenticationProvider,
  AuthenticationRegistry,
  Public,
} from '@nestjs/authentication';
import {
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
  Injectable,
  NotFoundException,
  Req,
  UseGuards,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Disposable HTTP fixture only; never register this credential source in AppModule.
type Principal = { id: string; realm: 'ordinary' | 'admin'; write: boolean };

@Injectable()
class FixtureAuthentication extends AuthenticationProvider<Principal> {
  constructor(@Inject(AuthenticationRegistry) registry: AuthenticationRegistry) {
    super();
    registry.registerProvider(this);
  }

  authenticate(context: ExecutionContext) {
    const token = this.header(context, 'authorization');
    const user: Principal | null =
      token === 'Bearer owner'
        ? { id: 'owner', realm: 'ordinary', write: true }
        : token === 'Bearer reader'
          ? { id: 'reader', realm: 'ordinary', write: false }
          : token === 'Bearer admin'
            ? { id: 'admin', realm: 'admin', write: true }
            : null;
    return user ? { user } : null;
  }
}

@Policy()
class FixturePolicy {
  ordinary(user: Principal | null) {
    return user?.realm === 'ordinary';
  }

  write(user: Principal | null) {
    return user?.write === true;
  }

  own(user: Principal | null, id: string) {
    return user?.realm === 'ordinary' && user.id === id;
  }
}

@Controller('poc')
@UseGuards(AuthorizationGuard)
@Can(FixturePolicy, 'ordinary')
class PolicyController {
  @Get('read')
  read() {
    return { allowed: true };
  }

  @Get('write')
  @Can(FixturePolicy, 'write')
  write() {
    return { allowed: true };
  }

  @Get('anyone')
  @Can.Anyone()
  anyone() {
    return { allowed: true };
  }

  @Get('public')
  @Public()
  publicRoute() {
    return { allowed: true };
  }
}

@Controller('isolated')
class IsolatedController {
  constructor(@Inject(AuthorizationService) private readonly authorization: AuthorizationService) {}

  @Get('legacy')
  legacy() {
    return { allowed: true };
  }

  @Get('undeclared')
  @UseGuards(AuthorizationGuard)
  undeclared() {
    return { allowed: true };
  }

  @Get('optional')
  @Authenticate({ optional: true })
  @UseGuards(AuthorizationGuard)
  @Can(FixturePolicy, 'ordinary')
  optional() {
    return { allowed: true };
  }

  @Get('service')
  async service(@Req() req: Request & { user: Principal }) {
    await this.authorization.authorize(FixturePolicy, 'own', req.user, 'owner');
    return { allowed: true };
  }

  @Get('missing')
  missing() {
    throw new NotFoundException();
  }
}

describe('AUTHZ02 isolated NestJS authorization experiment', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthenticationModule.forRoot(),
        AuthorizationModule.forRoot({ globalGuard: false }),
      ],
      controllers: [PolicyController, IsolatedController],
      providers: [FixtureAuthentication, FixturePolicy],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each([
    ['/poc/read', '', 401],
    ['/poc/read', 'owner', 200],
    ['/poc/read', 'reader', 200],
    ['/poc/read', 'admin', 403],
    ['/poc/write', 'owner', 200],
    ['/poc/write', 'reader', 403],
    ['/poc/write', 'admin', 403],
    ['/poc/anyone', '', 401],
    ['/poc/anyone', 'admin', 200],
    ['/poc/public', '', 200],
    ['/isolated/legacy', 'owner', 200],
    ['/isolated/legacy', '', 401],
    ['/isolated/undeclared', 'owner', 403],
    ['/isolated/optional', '', 401],
    ['/isolated/optional', 'owner', 200],
    ['/isolated/optional', 'admin', 403],
    ['/isolated/service', 'owner', 200],
    ['/isolated/service', 'reader', 403],
    ['/isolated/missing', 'owner', 404],
  ] as const)('%s with principal %s returns %i', async (path, token, status) => {
    const call = request(app.getHttpServer()).get(path);
    if (token) call.set('Authorization', 'Bearer ' + token);
    await call.expect(status);
  });

  it('service can() preserves boolean denial and authorize() rejects guests', async () => {
    const authorization = app.get(AuthorizationService);
    await expect(authorization.can(FixturePolicy, 'own', null, 'owner')).resolves.toBe(false);
    await expect(authorization.authorize(FixturePolicy, 'own', null, 'owner')).rejects.toThrow();
  });
});

@Controller('misordered')
@UseGuards(AuthorizationGuard, AuthenticationGuard)
@Can(FixturePolicy, 'ordinary')
class MisorderedController {
  @Get()
  read() {
    return { allowed: true };
  }
}

@Controller('ordered')
@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Can(FixturePolicy, 'ordinary')
class OrderedController {
  @Get()
  read() {
    return { allowed: true };
  }
}

describe('AUTHZ02 route-local guard ordering and startup diagnostics', () => {
  it('rejects authorization before the real authentication guard at startup', async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthenticationModule.forRoot({ globalGuard: false }),
        AuthorizationModule.forRoot({ globalGuard: false }),
      ],
      controllers: [MisorderedController],
      providers: [FixtureAuthentication, FixturePolicy],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    try {
      await expect(app.init()).rejects.toThrow(
        /AuthorizationGuard runs before AuthenticationGuard/,
      );
    } finally {
      await app.close();
    }
  });

  it('allows the same policy when route-local authentication executes first', async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthenticationModule.forRoot({ globalGuard: false }),
        AuthorizationModule.forRoot({ globalGuard: false }),
      ],
      controllers: [OrderedController],
      providers: [FixtureAuthentication, FixturePolicy],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    try {
      await app.init();
      await request(app.getHttpServer())
        .get('/ordered')
        .set('Authorization', 'Bearer owner')
        .expect(200);
      await request(app.getHttpServer()).get('/ordered').expect(401);
    } finally {
      await app.close();
    }
  });

  it('rejects an unregistered policy at startup', async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthenticationModule.forRoot({ globalGuard: false }),
        AuthorizationModule.forRoot({ globalGuard: false }),
      ],
      controllers: [OrderedController],
      providers: [FixtureAuthentication],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    try {
      await expect(app.init()).rejects.toThrow(/FixturePolicy is not registered/);
    } finally {
      await app.close();
    }
  });
});
