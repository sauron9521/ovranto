// Isolated compiled-runtime rehearsal entrypoint; excluded from normal API images.
// No test DI overrides, production bootstrap switch, or signed release publication.
import { readdirSync } from 'node:fs';

const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);

function localUrl(value, protocols) {
  const url = new URL(value);
  if (!protocols.includes(url.protocol) || !loopback.has(url.hostname)) {
    throw new Error('Expected loopback URL');
  }
  return url;
}

function requireIsolation(env) {
  if (
    env.AUTHZ_CANDIDATE_REHEARSAL !== '1' ||
    env.NODE_ENV !== 'test' ||
    !env.TEST_DATABASE_URL ||
    env.DATABASE_URL !== env.TEST_DATABASE_URL ||
    !env.TEST_REDIS_URL ||
    env.REDIS_URL !== env.TEST_REDIS_URL ||
    env.NOTIFICATION_DISPATCH_ENABLED !== 'false' ||
    env.NOTIFICATION_EMAIL_ENABLED !== 'false' ||
    env.NOTIFICATION_RETENTION_MODE !== 'off' ||
    env.ADMIN_MEMBERSHIP_SHADOW_MODE !== 'off' ||
    (env.ENABLE_OPENAPI && env.ENABLE_OPENAPI !== 'false') ||
    (env.HTTP_METRICS_ENABLED && env.HTTP_METRICS_ENABLED !== 'false') ||
    env.SMTP_URL ||
    env.SMTP_RECIPIENT_ALLOWLIST ||
    env.TRUSTED_PROXY_CIDRS ||
    env.AVATAR_STORAGE_DIR ||
    readdirSync(process.cwd()).length !== 0
  ) {
    throw new Error(
      'Expected explicit isolated rehearsal configuration and empty working directory',
    );
  }
  const db = localUrl(env.DATABASE_URL, ['postgres:', 'postgresql:']);
  if (!decodeURIComponent(db.pathname.slice(1)).toLowerCase().endsWith('_test')) {
    throw new Error('Expected disposable test database');
  }
  localUrl(env.REDIS_URL, ['redis:', 'rediss:']);
  for (const value of [
    env.APP_URL,
    env.JWT_ISSUER,
    ...env.CORS_ORIGINS.split(',').map((origin) => origin.trim()),
    ...[env.ADMIN_APP_URL, env.TRAINER_APP_URL].filter(Boolean),
  ]) {
    localUrl(value, ['http:', 'https:']);
  }
}

async function run() {
  // Check before importing any compiled application/configuration module.
  requireIsolation(process.env);
  await import('reflect-metadata');
  const { AuthenticationGuard } = await import('@nestjs/authentication');
  const { AuthorizationGuard } = await import('@nestjs/authorization');
  const { StandardSchemaValidationPipe } = await import('@nestjs/common');
  const { ConfigService } = await import('@nestjs/config');
  const { ApplicationConfig, NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../../dist/app.module.js');
  const { AuthorizationDeclarationGuard } =
    await import('../../dist/common/authorization/authorization-declaration.guard.js');
  const { enableUriVersioning } = await import('../../dist/common/http/uri-versioning.js');
  const { getCorsOrigins, getCsrfTrustedOrigins } =
    await import('../../dist/common/config/http.config.js');

  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  let closing = false;
  let lifetime;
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
  function stop(failed = false) {
    if (failed) process.exitCode = 1;
    void close().catch(() => {
      process.exitCode = 1;
    });
  }
  process.once('SIGTERM', () => stop());
  process.once('SIGINT', () => stop());
  if (process.connected) {
    process.once('disconnect', () => stop());
    process.once('message', (message) => stop(message !== 'stop'));
  }
  // Bound unattended rehearsal even without an IPC parent.
  lifetime = setTimeout(() => stop(true), 120_000);

  try {
    const config = app.get(ConfigService);
    const global = app.get(ApplicationConfig);
    const before = [...global.getGlobalGuards()];
    if (
      before.filter((guard) => guard instanceof AuthenticationGuard).length !== 1 ||
      before.some(
        (guard) =>
          guard instanceof AuthorizationGuard || guard instanceof AuthorizationDeclarationGuard,
      ) ||
      global.getGlobalRequestGuards().length !== 0
    ) {
      throw new Error('Unexpected baseline guard composition');
    }
    const declaration = new AuthorizationDeclarationGuard();
    app.useGlobalGuards(declaration);
    const after = global.getGlobalGuards();
    if (
      after.length !== before.length + 1 ||
      before.some((guard, index) => after[index] !== guard) ||
      after.at(-1) !== declaration
    ) {
      throw new Error('Unexpected candidate guard order');
    }
    enableUriVersioning(app);
    const origins = getCorsOrigins(config.getOrThrow('CORS_ORIGINS'));
    app.enableCors({
      origin: origins,
      credentials: true,
      methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE'],
    });
    app.enableCsrfProtection({
      trustedOrigins: getCsrfTrustedOrigins(
        config.getOrThrow('APP_URL'),
        origins,
        config.get('ADMIN_APP_URL'),
        config.get('TRAINER_APP_URL'),
      ),
    });
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    if (!address || typeof address === 'string' || address.address !== '127.0.0.1') {
      throw new Error('Expected loopback listener');
    }
    // Only a fixed marker and the ephemeral port; never dump config or errors.
    process.stdout.write('AUTHZ_CANDIDATE_READY ' + address.port + '\n');
    if (process.connected) {
      await new Promise((resolve, reject) =>
        process.send({ stage: 'ready', pid: process.pid, port: address.port }, (error) =>
          error ? reject(error) : resolve(),
        ),
      );
    }
  } catch (error) {
    await close();
    throw error;
  }
}

run().catch(() => {
  process.stderr.write('AUTHZ_CANDIDATE_REFUSED\n');
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
