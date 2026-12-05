import { enableUriVersioning } from '#common/http/uri-versioning';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../../src/app.module.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('Auth no-store before guards (AppModule + PostgreSQL)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    useTestDatabase();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    // Mirror main.ts, which enables request validation during production boot.
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    enableUriVersioning(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  }, 20_000);

  it('sets no-store on authentication guard rejection before controller interceptors', async () => {
    const response = await request(app.getHttpServer()).get('/auth/sessions');

    expect(response.status).toBe(401);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it.each(['/auth/token/refresh', '/v1/auth/token/refresh'])(
    'sets no-store when %s fails validation',
    async (path) => {
      await request(app.getHttpServer())
        .post(path)
        .send({ refreshToken: '' })
        .expect('Cache-Control', 'no-store')
        .expect(400);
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
