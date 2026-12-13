// Test-only child process. Never an application entrypoint or deployment artifact.
import 'reflect-metadata';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';

const loopback = ['127.0.0.1', 'localhost', '[::1]'];

async function run() {
  const env = process.env;
  const db = new URL(env.TEST_DATABASE_URL ?? 'postgresql://invalid.invalid');
  const redis = new URL(env.TEST_REDIS_URL ?? 'redis://invalid.invalid');
  if (
    !process.send ||
    !process.connected ||
    env.NODE_ENV !== 'test' ||
    env.AUTHZ_PROCESS_REHEARSAL !== '1' ||
    env.DATABASE_URL !== env.TEST_DATABASE_URL ||
    env.REDIS_URL !== env.TEST_REDIS_URL ||
    !['postgres:', 'postgresql:'].includes(db.protocol) ||
    !loopback.includes(db.hostname) ||
    !decodeURIComponent(db.pathname.slice(1)).toLowerCase().endsWith('_test') ||
    !['redis:', 'rediss:'].includes(redis.protocol) ||
    !loopback.includes(redis.hostname) ||
    env.NOTIFICATION_DISPATCH_ENABLED !== 'false' ||
    env.NOTIFICATION_EMAIL_ENABLED !== 'false' ||
    env.NOTIFICATION_RETENTION_MODE !== 'off' ||
    env.SMTP_URL
  ) {
    throw new Error('Expected an isolated authorization test invocation');
  }

  // The explicit build preserves decorator metadata and native package aliases.
  const { AppModule } = await import('../../dist/app.module.js');
  const { AuthorizationDeclarationGuard } =
    await import('../../dist/common/authorization/authorization-declaration.guard.js');
  const { enableUriVersioning } = await import('../../dist/common/http/uri-versioning.js');
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app = module.createNestApplication({ logger: false });
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    clearTimeout(lifetime);
    try {
      await app.close();
    } finally {
      if (process.connected) process.disconnect();
    }
  }
  const lifetime = setTimeout(() => {
    void close().catch(() => {
      process.exitCode = 1;
    });
  }, 90_000);
  process.once('disconnect', () => {
    void close().catch(() => {
      process.exitCode = 1;
    });
  });
  process.once('message', (message) => {
    if (message !== 'stop') process.exitCode = 1;
    void close().catch(() => {
      process.exitCode = 1;
    });
  });
  try {
    app.useGlobalGuards(new AuthorizationDeclarationGuard());
    enableUriVersioning(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    if (!address || typeof address === 'string' || address.address !== '127.0.0.1')
      throw new Error('Expected loopback listener');
    await new Promise((resolve, reject) =>
      process.send({ stage: 'ready', pid: process.pid, port: address.port }, (error) =>
        error ? reject(error) : resolve(),
      ),
    );
  } catch (error) {
    await close();
    throw error;
  }
}

run().catch(() => {
  // Never print environment, credentials, request bodies or arbitrary errors.
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
