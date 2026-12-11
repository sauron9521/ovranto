import { enableUriVersioning } from '#common/http/uri-versioning';
import { randomUUID } from 'node:crypto';

import { type INestApplication } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { WorkoutsController } from '../../../src/interfaces/athlete/workouts/controllers/workouts.controller.js';
import { WorkoutsService } from '../../../src/core/workouts/services/workouts.service.js';

describe('workout set updates (HTTP rate limit)', () => {
  let app: INestApplication;
  const updateSet = vi.fn().mockResolvedValue({ status: 'COMPLETED' });
  const update = vi.fn().mockResolvedValue({ title: 'Updated workout' });

  beforeAll(async () => {
    // Exercise the actual decorated WorkoutsController and Nest throttler
    // without touching Prisma, authentication sessions, or production storage.
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 10 }] })],
      controllers: [WorkoutsController],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: WorkoutsService, useValue: { updateSet, update } },
        {
          provide: AuthorizationService,
          useValue: {
            authorize: vi
              .fn()
              .mockRejectedValue(new Error('Read authorization is outside this mutation fixture')),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    enableUriVersioning(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('shares the 120-per-minute set update limit across URI forms', async () => {
    const workoutId = randomUUID();
    const setId = randomUUID();
    const endpoint = `/workouts/${workoutId}/sets/${setId}`;
    const server = app.getHttpServer();
    const paths = [endpoint, '/v1' + endpoint];

    for (let i = 0; i < 120; i++) {
      await request(server)
        .patch(paths[i % 2]!)
        .send({ status: 'COMPLETED', actualReps: 8 })
        .expect(200);
    }

    for (const path of paths) {
      await request(server).patch(path).send({ status: 'COMPLETED', actualReps: 8 }).expect(429);
    }

    expect(updateSet).toHaveBeenCalledTimes(120);
  }, 20_000);

  it('shares the default workout edit limit independently of the set update budget', async () => {
    const server = app.getHttpServer();
    const endpoint = `/workouts/${randomUUID()}`;
    const paths = [endpoint, '/v1' + endpoint];

    for (let i = 0; i < 10; i++) {
      await request(server)
        .patch(paths[i % 2]!)
        .send({ title: 'Updated workout' })
        .expect(200);
    }

    for (const path of paths) {
      await request(server).patch(path).send({ title: 'Updated workout' }).expect(429);
    }
    expect(update).toHaveBeenCalledTimes(10);
  }, 10_000);
});
