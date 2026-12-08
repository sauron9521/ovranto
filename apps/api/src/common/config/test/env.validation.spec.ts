import { describe, expect, it } from 'vitest';
import { validateEnv } from '../env.validation.js';

const validDev = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://user:password@localhost:5432/gym',
  JWT_SECRET: 'test-secret',
  JWT_ISSUER: 'http://localhost:3000',
  APP_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000,http://localhost:3001',
};

const validProd = {
  ...validDev,
  NODE_ENV: 'production',
  JWT_SECRET: '7tQzM8veL3hrC9spF6jW2baX5kYeP4nB',
  JWT_ISSUER: 'https://api.example.test',
  APP_URL: 'https://app.example.test',
  CORS_ORIGINS: 'https://app.example.test',
  SMTP_URL: 'smtps://mailer.example.test:465',
  MAIL_FROM: 'Gym API <no-reply@example.test>',
};

describe('validateEnv', () => {
  it('accepts development and supplies defaults', () => {
    const env = validateEnv(validDev);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.DATABASE_POOL_MAX).toBe(10);
    expect(env.DATABASE_POOL_CONNECT_TIMEOUT_MS).toBe(5_000);
    expect(env.DATABASE_POOL_IDLE_TIMEOUT_MS).toBe(10_000);
    expect(env.ENABLE_OPENAPI).toBe(false);
    expect(env.NOTIFICATION_DISPATCH_ENABLED).toBe(false);
    expect(env.NOTIFICATION_EMAIL_ENABLED).toBe(false);
    expect(env.NOTIFICATION_RETENTION_MODE).toBe('off');
    expect(env.NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES).toBe(3);
    expect(env.LOG_LEVEL).toBe('log');
    expect(env.REDIS_URL).toBeUndefined();
    expect(env.TRUSTED_PROXY_CIDRS).toBeUndefined();
  });

  it('requires an explicit valid notification dispatch opt-in', () => {
    expect(
      validateEnv({ ...validProd, NOTIFICATION_DISPATCH_ENABLED: 'true' })
        .NOTIFICATION_DISPATCH_ENABLED,
    ).toBe(true);
    expect(() => validateEnv({ ...validDev, NOTIFICATION_DISPATCH_ENABLED: '1' })).toThrow(
      'Invalid environment configuration',
    );
  });

  it('requires both dispatch opt-in and actual SMTP for optional email', () => {
    expect(
      validateEnv({
        ...validProd,
        NOTIFICATION_DISPATCH_ENABLED: 'true',
        NOTIFICATION_EMAIL_ENABLED: 'true',
      }).NOTIFICATION_EMAIL_ENABLED,
    ).toBe(true);
    for (const extra of [
      { NOTIFICATION_EMAIL_ENABLED: 'true' },
      { NOTIFICATION_EMAIL_ENABLED: 'true', NOTIFICATION_DISPATCH_ENABLED: 'true' },
      { NOTIFICATION_EMAIL_ENABLED: '1' },
    ])
      expect(() => validateEnv({ ...validDev, ...extra })).toThrow(
        'Invalid environment configuration',
      );
  });

  it('validates a static notification worker admission limit without enabling jobs', () => {
    for (const limit of ['1', '2', '3']) {
      expect(
        validateEnv({ ...validDev, NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: limit }),
      ).toMatchObject({
        NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: Number(limit),
        NOTIFICATION_DISPATCH_ENABLED: false,
        NOTIFICATION_EMAIL_ENABLED: false,
        NOTIFICATION_RETENTION_MODE: 'off',
      });
    }
    for (const limit of ['0', '4', '1.5', 'true', '', ' 2 ']) {
      expect(() =>
        validateEnv({ ...validDev, NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: limit }),
      ).toThrow('Invalid environment configuration');
    }
  });

  it('requires explicit valid notification retention mode', () => {
    for (const mode of ['off', 'preview', 'apply'] as const)
      expect(
        validateEnv({ ...validDev, NOTIFICATION_RETENTION_MODE: mode }).NOTIFICATION_RETENTION_MODE,
      ).toBe(mode);
    expect(() => validateEnv({ ...validDev, NOTIFICATION_RETENTION_MODE: 'true' })).toThrow(
      'Invalid environment configuration',
    );
  });

  it('accepts bounded PostgreSQL pool settings from environment strings', () => {
    expect(
      validateEnv({
        ...validDev,
        DATABASE_POOL_MAX: '4',
        DATABASE_POOL_CONNECT_TIMEOUT_MS: '1500',
        DATABASE_POOL_IDLE_TIMEOUT_MS: '3000',
      }),
    ).toMatchObject({
      DATABASE_POOL_MAX: 4,
      DATABASE_POOL_CONNECT_TIMEOUT_MS: 1500,
      DATABASE_POOL_IDLE_TIMEOUT_MS: 3000,
    });
  });

  it.each([
    { DATABASE_POOL_MAX: '0' },
    { DATABASE_POOL_MAX: '51' },
    { DATABASE_POOL_MAX: '2.5' },
    { DATABASE_POOL_CONNECT_TIMEOUT_MS: '0' },
    { DATABASE_POOL_CONNECT_TIMEOUT_MS: '30001' },
    { DATABASE_POOL_IDLE_TIMEOUT_MS: '0' },
    { DATABASE_POOL_IDLE_TIMEOUT_MS: '120001' },
  ])('rejects unsafe pool configuration %j', (override) => {
    expect(() => validateEnv({ ...validDev, ...override })).toThrow(
      'Invalid environment configuration',
    );
  });

  it('normalizes optional log level and rejects unsupported values', () => {
    expect(validateEnv({ ...validDev, LOG_LEVEL: 'debug' }).LOG_LEVEL).toBe('debug');
    expect(validateEnv({ ...validDev, LOG_LEVEL: '' }).LOG_LEVEL).toBe('log');
    expect(() => validateEnv({ ...validDev, LOG_LEVEL: 'trace' })).toThrow(
      'Invalid environment configuration: LOG_LEVEL',
    );
  });

  it('accepts test configuration without SMTP', () => {
    expect(validateEnv({ ...validDev, NODE_ENV: 'test' }).SMTP_URL).toBeUndefined();
  });

  it('accepts production with encrypted SMTP', () => {
    expect(validateEnv(validProd).SMTP_URL).toBe(validProd.SMTP_URL);
  });

  it('accepts the Cloudflare SMTPS configuration and optional staging allowlist', () => {
    const SMTP_URL = 'smtps://api_token:fixture-only@smtp.mx.cloudflare.net:465';
    const MAIL_FROM = 'OVRANTO <noreply@notify.ovranto.com>';
    const SMTP_RECIPIENT_ALLOWLIST = 'tester@example.test, other@example.test';
    expect(
      validateEnv({ ...validProd, SMTP_URL, MAIL_FROM, SMTP_RECIPIENT_ALLOWLIST }),
    ).toMatchObject({
      SMTP_URL,
      MAIL_FROM,
      SMTP_RECIPIENT_ALLOWLIST,
    });
    expect(validateEnv(validProd).SMTP_RECIPIENT_ALLOWLIST).toBeUndefined();
  });

  it.each([' ', '*', 'tester@example.test,', 'Display <tester@example.test>'])(
    'rejects malformed recipient allowlist %j',
    (SMTP_RECIPIENT_ALLOWLIST) => {
      expect(() => validateEnv({ ...validProd, SMTP_RECIPIENT_ALLOWLIST })).toThrow(
        /SMTP_RECIPIENT_ALLOWLIST/,
      );
    },
  );

  it('rejects a recipient allowlist without SMTP', () => {
    expect(() =>
      validateEnv({ ...validDev, SMTP_RECIPIENT_ALLOWLIST: 'tester@example.test' }),
    ).toThrow(/SMTP_RECIPIENT_ALLOWLIST/);
  });

  it('accepts named or exact trusted proxies and Redis TLS URL', () => {
    const env = validateEnv({
      ...validDev,
      REDIS_URL: 'rediss://:secret@redis.internal:6380/0',
      TRUSTED_PROXY_CIDRS: 'loopback,10.12.0.0/16,::1',
    });
    expect(env.REDIS_URL).toContain('rediss://');
    expect(env.TRUSTED_PROXY_CIDRS).toBe('loopback,10.12.0.0/16,::1');
  });

  it('parses optional values and booleans', () => {
    const env = validateEnv({
      ...validDev,
      PORT: '4000',
      SMTP_URL: '',
      MAIL_FROM: '',
      ENABLE_OPENAPI: 'true',
    });
    expect(env.PORT).toBe(4000);
    expect(env.ENABLE_OPENAPI).toBe(true);
    expect(env.MAIL_FROM).toBeUndefined();
  });

  it.each([
    ['missing DATABASE_URL', { DATABASE_URL: undefined }],
    ['invalid database protocol', { DATABASE_URL: 'https://db.example.test' }],
    ['missing JWT_SECRET', { JWT_SECRET: '' }],
    ['invalid PORT', { PORT: '70000' }],
    ['invalid OPENAPI toggle', { ENABLE_OPENAPI: 'yes' }],
    ['wildcard CORS', { CORS_ORIGINS: '*' }],
    ['CORS origin with path', { CORS_ORIGINS: 'https://app.example.test/path' }],
    ['URL credentials', { APP_URL: 'https://user:pw@app.example.test' }],
    ['invalid SMTP protocol', { SMTP_URL: 'https://smtp.example.test' }],
    ['Trainer origin with path', { TRAINER_APP_URL: 'https://trainer.example.test/private' }],
    ['Trainer origin credentials', { TRAINER_APP_URL: 'https://u:p@trainer.example.test' }],
    ['invalid Redis protocol', { REDIS_URL: 'https://redis.example.test' }],
    ['Redis URL query', { REDIS_URL: 'redis://localhost:6379/?foo=bar' }],
    ['all proxies trusted', { TRUSTED_PROXY_CIDRS: '0.0.0.0/0' }],
    ['trust every proxy', { TRUSTED_PROXY_CIDRS: '*' }],
    ['trust proxy by hops', { TRUSTED_PROXY_CIDRS: '1' }],
    ['CIDR with bad prefix', { TRUSTED_PROXY_CIDRS: '10.1.0.0/88' }],
    ['MAIL_FROM header injection', { MAIL_FROM: 'a@example.test\r\nBcc: bad@example.test' }],
  ])('rejects %s', (_label, override) => {
    expect(() => validateEnv({ ...validDev, ...override })).toThrow(
      'Invalid environment configuration',
    );
  });

  it.each([
    ['weak secret', { JWT_SECRET: 'a'.repeat(40) }],
    ['HTTP app URL', { APP_URL: 'http://app.example.test' }],
    ['HTTP issuer', { JWT_ISSUER: 'http://api.example.test' }],
    ['HTTP origin', { CORS_ORIGINS: 'http://app.example.test' }],
    ['HTTP Trainer origin', { TRAINER_APP_URL: 'http://trainer.example.test' }],
    ['missing SMTP', { SMTP_URL: undefined }],
    ['unencrypted SMTP', { SMTP_URL: 'smtp://mailer.example.test:587' }],
    ['missing sender', { MAIL_FROM: undefined }],
  ])('rejects unsafe production %s', (_label, override) => {
    expect(() => validateEnv({ ...validProd, ...override })).toThrow(
      'Invalid environment configuration',
    );
  });

  it('accepts exact production Trainer origin for independent cookie sessions', () => {
    expect(
      validateEnv({ ...validProd, TRAINER_APP_URL: 'https://trainer.example.test' })
        .TRAINER_APP_URL,
    ).toBe('https://trainer.example.test');
    expect(validateEnv({ ...validDev, TRAINER_APP_URL: '' }).TRAINER_APP_URL).toBeUndefined();
  });

  it('never exposes credential values in validation diagnostics', () => {
    const secret = 'secret-smtp-password';
    expect(() =>
      validateEnv({
        ...validProd,
        SMTP_URL: 'smtp://user:' + secret + '@mailer.example.test:587',
      }),
    ).toThrowError(/SMTP_URL/);
    try {
      validateEnv({ ...validProd, SMTP_URL: 'smtp://user:' + secret + '@mailer.example.test:587' });
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });
});
