import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { AppModule } from '../../../src/app.module.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';
import { AuthorizationDeclarationGuard } from '#common/authorization/authorization-declaration.guard';

describe.each([
  { mode: 'baseline', candidate: false },
  { mode: 'declaration rehearsal', candidate: true },
])('Authentication integration (e2e): $mode', ({ candidate }) => {
  let app: INestApplication;
  let prisma: PrismaService;

  const email = `integration-${randomUUID()}@example.com`;
  const password = 'StrongGym123!';

  beforeAll(async () => {
    useTestDatabase();
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(process.env.TEST_DATABASE_URL!).hostname,
      )
    )
      throw new Error('Account authorization rehearsal requires disposable loopback PostgreSQL');

    // Потрібне для конфігурації AuthenticationModule.
    process.env.APP_URL ??= 'http://localhost:3000';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(Mailer)
      .useValue({
        send: vi.fn().mockResolvedValue(undefined),
      })
      .compile();

    app = moduleRef.createNestApplication();
    if (candidate) app.useGlobalGuards(new AuthorizationDeclarationGuard());

    app.useGlobalPipes(new StandardSchemaValidationPipe());

    await app.init();

    prisma = app.get(PrismaService);
  }, 20_000);

  afterAll(async () => {
    try {
      if (prisma) {
        // Видаляємо лише користувача, створеного цим тестом.
        await prisma.user.deleteMany({
          where: { email },
        });
      }
    } finally {
      if (app) {
        await app.close();
      }
    }
  }, 20_000);

  it('registers a user, stores a password hash, rejects duplicates and authenticates credentials', async () => {
    // 1. Реєстрація через HTTP.
    const signUpResponse = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password });

    expect(signUpResponse.status).toBe(201);
    expect(signUpResponse.body).toHaveProperty('id');
    expect(signUpResponse.body.email).toBe(email);
    expect(signUpResponse.body).not.toHaveProperty('passwordHash');
    expect(signUpResponse.body).not.toHaveProperty('password');

    // 2. Перевіряємо, що користувач справді збережений у PostgreSQL.
    const savedUser = await prisma.user.findUnique({
      where: { email },
    });

    expect(savedUser).not.toBeNull();
    expect(savedUser?.email).toBe(email);
    expect(savedUser?.passwordHash).toBeTruthy();
    expect(savedUser?.passwordHash).not.toBe(password);

    // 3. Повторна реєстрація з тією самою адресою.
    const duplicateResponse = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password });

    expect(duplicateResponse.status).toBe(409);

    // 4. Неправильний пароль.
    const invalidSignInResponse = await request(app.getHttpServer()).post('/auth/login').send({
      email,
      password: 'WrongGym123!',
    });

    expect(invalidSignInResponse.status).toBe(401);

    // 5. Правильний пароль.
    const validSignInResponse = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password });

    expect(validSignInResponse.status).toBe(200);
    expect(validSignInResponse.body).toHaveProperty('mfaRequired', false);
  }, 20_000);
});
