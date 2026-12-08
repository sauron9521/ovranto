import { ModulesContainer, NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import { SchedulerRegistry } from '@nestjs/schedule';
import { describe, expect, it, vi } from 'vitest';

import { WorkerModule, validateWorkerCompositionEnv } from '../../../src/worker.module.js';
import { NotificationWorkerModule } from '../../../src/core/notifications/notification-worker.module.js';
import { OutboxDispatchService } from '../../../src/core/notifications/services/outbox-dispatch.service.js';
import { NotificationEmailDispatchService } from '../../../src/core/notifications/services/notification-email-dispatch.service.js';
import { NotificationRetentionService } from '../../../src/core/notifications/services/notification-retention.service.js';
import { NotificationWorkerMetricsRegistry } from '../../../src/common/http-metrics/notification-worker-metrics.registry.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

const fixture = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://fixture:fixture@localhost/worker_test',
  TEST_DATABASE_URL: 'postgresql://fixture:fixture@localhost/worker_test',
  JWT_SECRET: 'fixture-only-secret',
  JWT_ISSUER: 'http://localhost:3000',
  APP_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000',
};

describe('Worker composition check (BW-R04)', () => {
  it('preserves validated off defaults', () => {
    expect(validateWorkerCompositionEnv(fixture)).toMatchObject({
      NOTIFICATION_DISPATCH_ENABLED: false,
      NOTIFICATION_EMAIL_ENABLED: false,
      NOTIFICATION_RETENTION_MODE: 'off',
    });
  });

  it.each([
    { NODE_ENV: 'production' },
    { NODE_ENV: 'development' },
    { NODE_ENV: undefined },
    { TEST_DATABASE_URL: undefined },
    { DATABASE_URL: 'postgresql://fixture:fixture@localhost/other_test' },
    {
      DATABASE_URL: 'postgresql://fixture:fixture@localhost/worker',
      TEST_DATABASE_URL: 'postgresql://fixture:fixture@localhost/worker',
    },
    { NOTIFICATION_DISPATCH_ENABLED: 'true' },
    {
      NOTIFICATION_DISPATCH_ENABLED: 'true',
      NOTIFICATION_EMAIL_ENABLED: 'true',
      SMTP_URL: 'smtp://localhost:2525',
    },
    { NOTIFICATION_RETENTION_MODE: 'preview' },
    { NOTIFICATION_RETENTION_MODE: 'apply' },
  ])('rejects an unsafe or active configuration before provider creation (%#)', (override) => {
    expect(() => validateWorkerCompositionEnv({ ...fixture, ...override })).toThrow();
  });

  it('initializes only the required worker context and closes its real database pool', async () => {
    useTestDatabase();
    const context = await NestFactory.createApplicationContext(
      await WorkerModule.forCompositionCheck(),
      { logger: false, abortOnError: false },
    );
    const prisma = context.get(PrismaService);
    const disconnect = vi.spyOn(prisma, '$disconnect');
    try {
      const modules = [...context.get(ModulesContainer).values()];
      expect(modules.every((module) => module.controllers.size === 0)).toBe(true);
      const names = modules.map((module) => module.metatype?.name);
      expect(names).not.toContain('AppModule');
      expect(names).not.toContain('ScheduleModule');
      expect(names).not.toContain('AuthenticationModule');
      expect(names).not.toContain('AccountsModule');
      expect(names).not.toContain('NotificationsModule');
      expect(names).not.toContain('RateLimitStorageModule');
      expect(names.filter((name) => name === 'NotificationWorkerModule')).toHaveLength(1);
      expect(() => context.get(SchedulerRegistry)).toThrow();

      const worker = context.select(NotificationWorkerModule);
      for (const provider of [
        OutboxDispatchService,
        NotificationEmailDispatchService,
        NotificationRetentionService,
      ]) {
        expect(worker.get(provider, { strict: true })).toBeInstanceOf(provider);
        expect(modules.filter((module) => module.providers.has(provider))).toHaveLength(1);
      }
      expect(context.get(NotificationWorkerMetricsRegistry)).toBeInstanceOf(
        NotificationWorkerMetricsRegistry,
      );
      expect(context.get(Mailer)).toBeInstanceOf(Mailer);
      expect(context.get(ConfigService).get('NOTIFICATION_DISPATCH_ENABLED')).toBe(false);
      expect(await prisma.$queryRaw`SELECT 1 AS ready`).toEqual([{ ready: 1 }]);
    } finally {
      await context.close();
    }
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
