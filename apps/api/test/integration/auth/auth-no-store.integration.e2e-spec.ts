import { enableUriVersioning } from '#common/http/uri-versioning';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';
import { compareAuthorizationResponses } from './authorization-http-parity.js';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Auth no-store before guards (AppModule + PostgreSQL): $mode', ({ candidate }) => {
  let app: INestApplication;

  beforeAll(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Account authorization rehearsal requires disposable loopback PostgreSQL');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());
    // Mirror main.ts, which enables request validation during production boot.
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    enableUriVersioning(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  }, 20_000);

  it('sets no-store on authentication guard rejection before controller interceptors', async () => {
    const compare = compareAuthorizationResponses(app);
    for (const prefix of ['', '/v1']) {
      await compare(
        () => request(app.getHttpServer()).get(prefix + '/auth/sessions'),
        401,
        'guard',
      );
    }
  });

  it.each(['/auth/token/refresh', '/v1/auth/token/refresh'])(
    'sets no-store when %s fails validation',
    async (path) => {
      await compareAuthorizationResponses(app)(
        () => request(app.getHttpServer()).post(path).send({ refreshToken: '' }),
        400,
        'handler',
      );
    },
  );

  it('leaves unsupported major versions unregistered', async () => {
    await request(app.getHttpServer()).post('/v2/auth/token/refresh').expect(404);
  });

  it('does not add no-store to unrelated health endpoints', async () => {
    const response = await request(app.getHttpServer()).get('/health/live');

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBeUndefined();
  });
});
