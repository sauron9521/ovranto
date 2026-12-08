import { z } from 'zod';

import { createMfaEncryptionOptions } from './mfa-keyring.config.js';
import { isTrustedProxyList } from './proxy.config.js';
import { isValidOperatorSuperAdminIds } from '../rbac/operator-superadmin-allowlist.js';

const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);

const optionalString = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

function isPublicHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function isPostgresUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'postgres:' || url.protocol === 'postgresql:') && Boolean(url.hostname)
    );
  } catch {
    return false;
  }
}

function isRedisUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'redis:' || url.protocol === 'rediss:') &&
      Boolean(url.hostname) &&
      !url.hash &&
      !url.search &&
      (url.pathname === '' ||
        url.pathname === '/' ||
        (url.pathname.startsWith('/') && /^[0-9]{1,2}$/.test(url.pathname.slice(1))))
    );
  } catch {
    return false;
  }
}

function isSmtpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'smtp:' || url.protocol === 'smtps:') && Boolean(url.hostname) && !url.hash
    );
  } catch {
    return false;
  }
}

function isMailFrom(value: string): boolean {
  if (/[\r\n]/.test(value)) return false;
  const address = value.includes('<') ? /^[^<>]+ <([^<>\s]+)>$/.exec(value)?.[1] : value;
  return typeof address === 'string' && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(address);
}

function getOrigins(value: string): string[] | null {
  const origins = value.split(',').map((item) => item.trim());
  if (origins.some((origin) => !origin || !isPublicHttpUrl(origin))) {
    return null;
  }
  for (const origin of origins) {
    if (new URL(origin).origin !== origin) return null;
  }
  return origins;
}

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1).refine(isPostgresUrl, 'Must be a PostgreSQL connection URL'),
  DATABASE_POOL_MAX: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(50).default(10),
  ),
  DATABASE_POOL_CONNECT_TIMEOUT_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(250).max(30_000).default(5_000),
  ),
  DATABASE_POOL_IDLE_TIMEOUT_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1_000).max(120_000).default(10_000),
  ),
  JWT_SECRET: z.string().min(1),
  // Reserved for the gated MFA rollout.
  MFA_ENCRYPTION_KEYS: z.preprocess(emptyToUndefined, z.string().max(512).optional()),
  JWT_ISSUER: z
    .string()
    .min(1)
    .refine(isPublicHttpUrl, 'Must be an HTTP(S) URL without credentials'),
  APP_URL: z.string().min(1).refine(isPublicHttpUrl, 'Must be an HTTP(S) URL without credentials'),
  CORS_ORIGINS: z
    .string()
    .min(1)
    .refine(
      (value) => getOrigins(value) !== null,
      'Must be a comma-separated list of HTTP(S) origins',
    ),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(3000)),
  SMTP_URL: z.preprocess(
    emptyToUndefined,
    z.string().trim().refine(isSmtpUrl, 'Must be an smtp:// or smtps:// URL').optional(),
  ),
  SMTP_RECIPIENT_ALLOWLIST: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .max(4096)
      .refine(
        (value) =>
          value
            .split(',')
            .every((address) => /^[^\s<>@,]+@[^\s<>@,]+\.[^\s<>@,]+$/.test(address.trim())),
        'Must be a comma-separated list of bare email addresses',
      )
      .optional(),
  ),
  MAIL_FROM: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .max(254)
      .refine(isMailFrom, 'Must be an email address or Display Name <email>')
      .optional(),
  ),
  LOG_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(['fatal', 'error', 'warn', 'log', 'debug', 'verbose']).default('log'),
  ),
  ENABLE_OPENAPI: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  NOTIFICATION_DISPATCH_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  NOTIFICATION_EMAIL_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: z
    .enum(['1', '2', '3'])
    .default('3')
    .transform((value) => Number(value)),
  NOTIFICATION_RETENTION_MODE: z.enum(['off', 'preview', 'apply']).default('off'),
  HTTP_METRICS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // 32 random bytes base64url-encoded = 43 characters; avoid weak passwords.
  HTTP_METRICS_TOKEN: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9_-]{43,128}$/)
      .optional(),
  ),
  TRAINER_APP_URL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .refine(
        (value) => isPublicHttpUrl(value) && new URL(value).origin === value,
        'Must be an HTTP(S) origin without path, query or credentials',
      )
      .optional(),
  ),
  ADMIN_APP_URL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .refine(
        (value) => isPublicHttpUrl(value) && new URL(value).origin === value,
        'Must be an HTTP(S) origin without path, query or credentials',
      )
      .optional(),
  ),
  ADMIN_MEMBERSHIP_SHADOW_MODE: z.enum(['off', 'compare']).default('off'),
  SUPERADMIN_USER_IDS: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .min(1)
      .max(1024)
      .refine(isValidOperatorSuperAdminIds, 'Expected 1–20 distinct UUIDs')
      .optional(),
  ),
  AVATAR_STORAGE_DIR: optionalString,
  REDIS_URL: z.preprocess(
    emptyToUndefined,
    z.string().trim().refine(isRedisUrl, 'Must be a redis:// or rediss:// URL').optional(),
  ),
  TRUSTED_PROXY_CIDRS: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .refine(isTrustedProxyList, 'Must be trusted IPs, CIDRs or named local subnets')
      .optional(),
  ),
});

export const envSchema = baseEnvSchema.superRefine((env, ctx) => {
  if (env.MFA_ENCRYPTION_KEYS !== undefined) {
    try {
      createMfaEncryptionOptions(env.MFA_ENCRYPTION_KEYS, env.JWT_SECRET);
    } catch {
      ctx.addIssue({
        code: 'custom',
        path: ['MFA_ENCRYPTION_KEYS'],
        message: 'Expected 1–5 distinct random 32-byte base64url keys independent of JWT_SECRET',
      });
    }
  }
  if (env.HTTP_METRICS_ENABLED && !env.HTTP_METRICS_TOKEN) {
    ctx.addIssue({
      code: 'custom',
      path: ['HTTP_METRICS_TOKEN'],
      message: 'A random base64url scrape token is required when HTTP metrics are enabled',
    });
  }
  if (env.NOTIFICATION_EMAIL_ENABLED && (!env.NOTIFICATION_DISPATCH_ENABLED || !env.SMTP_URL)) {
    ctx.addIssue({
      code: 'custom',
      path: ['NOTIFICATION_EMAIL_ENABLED'],
      message:
        'Optional notification email requires enabled dispatch and configured SMTP transport',
    });
  }
  if (env.SMTP_RECIPIENT_ALLOWLIST && !env.SMTP_URL) {
    ctx.addIssue({
      code: 'custom',
      path: ['SMTP_RECIPIENT_ALLOWLIST'],
      message: 'SMTP recipient allowlist requires configured SMTP transport',
    });
  }
  if (env.NODE_ENV !== 'production') return;

  for (const key of ['APP_URL', 'JWT_ISSUER'] as const) {
    if (new URL(env[key]).protocol !== 'https:') {
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message: 'HTTPS is required in production',
      });
    }
  }

  if (Buffer.byteLength(env.JWT_SECRET, 'utf8') < 32 || new Set(env.JWT_SECRET).size < 8) {
    ctx.addIssue({
      code: 'custom',
      path: ['JWT_SECRET'],
      message: 'Use a randomly generated secret of at least 32 bytes',
    });
  }

  if (!env.SMTP_URL) {
    ctx.addIssue({
      code: 'custom',
      path: ['SMTP_URL'],
      message: 'SMTP transport is required in production',
    });
  } else if (new URL(env.SMTP_URL).protocol !== 'smtps:') {
    ctx.addIssue({
      code: 'custom',
      path: ['SMTP_URL'],
      message: 'Use smtps:// for encrypted production SMTP',
    });
  }

  if (!env.MAIL_FROM) {
    ctx.addIssue({
      code: 'custom',
      path: ['MAIL_FROM'],
      message: 'MAIL_FROM is required in production',
    });
  }

  if (env.TRAINER_APP_URL && new URL(env.TRAINER_APP_URL).protocol !== 'https:') {
    ctx.addIssue({
      code: 'custom',
      path: ['TRAINER_APP_URL'],
      message: 'Production Trainer origin must use HTTPS',
    });
  }

  if (env.ADMIN_APP_URL && new URL(env.ADMIN_APP_URL).protocol !== 'https:') {
    ctx.addIssue({
      code: 'custom',
      path: ['ADMIN_APP_URL'],
      message: 'Production Admin origin must use HTTPS',
    });
  }

  const origins = getOrigins(env.CORS_ORIGINS);
  if (origins?.some((origin) => new URL(origin).protocol !== 'https:')) {
    ctx.addIssue({
      code: 'custom',
      path: ['CORS_ORIGINS'],
      message: 'All production origins must use HTTPS',
    });
  }
});

export type AppEnv = z.infer<typeof envSchema>;
