import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { ModulesContainer, NestFactory } from '@nestjs/core';
import { AuthenticationRegistry } from '@nestjs/authentication';
import {
  AuthorizationGuard,
  AuthorizationModule,
  AuthorizationService,
} from '@nestjs/authorization';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import { CronExpression, SchedulerRegistry } from '@nestjs/schedule';
import { describe, expect, it, vi } from 'vitest';

import { ApiOnlyModule } from '../../../src/api-only.module.js';
import { WorkerModule } from '../../../src/worker.module.js';
import { validateRoleCompositionEnv } from '../../../src/common/config/role-composition.config.js';
import { enableUriVersioning } from '#common/http/uri-versioning';
import { createOpenApiDocument } from '#infra/openapi/openapi';
import { TokenCleanupService } from '../../../src/core/authentication/services/token-cleanup.service.js';
import { AvatarOrphanCleanupService } from '../../../src/core/accounts/avatar/avatar-orphan-cleanup.service.js';
import { NotificationWorkerAdmissionService } from '../../../src/core/notifications/services/notification-worker-admission.service.js';
import { OutboxDispatchRepository } from '../../../src/core/notifications/repositories/outbox-dispatch.repository.js';
import { NotificationWorkerHealthService } from '../../../src/core/notifications/services/notification-worker-health.service.js';
import { NotificationWorkerModule } from '../../../src/core/notifications/notification-worker.module.js';
import { OutboxDispatchService } from '../../../src/core/notifications/services/outbox-dispatch.service.js';
import { NotificationEmailDispatchService } from '../../../src/core/notifications/services/notification-email-dispatch.service.js';
import { NotificationRetentionRepository } from '../../../src/core/notifications/repositories/notification-retention.repository.js';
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

/** Both independent worker compositions must remain free of HTTP identity
 * and policy providers, even when a separate HTTP context exists. */
function expectWorkerAuthorizationIsolation(context: INestApplicationContext): void {
  const modules = [...context.get(ModulesContainer).values()];
  expect(modules.every((module) => module.controllers.size === 0)).toBe(true);
  expect(modules.map((module) => module.metatype)).not.toContain(ApiAuthorizationModule);
  expect(modules.map((module) => module.metatype)).not.toContain(AuthorizationModule);
  for (const provider of [AuthenticationRegistry, AuthorizationGuard, AuthorizationService]) {
    expect(modules.some((module) => module.providers.has(provider))).toBe(false);
    expect(() => context.get(provider)).toThrow();
  }
}

describe('Worker composition check (BW-R04)', () => {
  it('preserves validated off defaults', () => {
    expect(validateRoleCompositionEnv(fixture)).toMatchObject({
      NOTIFICATION_DISPATCH_ENABLED: false,
      NOTIFICATION_EMAIL_ENABLED: false,
      NOTIFICATION_RETENTION_MODE: 'off',
      NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: 3,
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
    expect(() => validateRoleCompositionEnv({ ...fixture, ...override })).toThrow();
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
      expectWorkerAuthorizationIsolation(context);
      expect(names.filter((name) => name === 'NotificationWorkerModule')).toHaveLength(1);
      expect(() => context.get(SchedulerRegistry)).toThrow();

      const worker = context.select(NotificationWorkerModule);
      for (const provider of [
        OutboxDispatchService,
        NotificationEmailDispatchService,
        NotificationRetentionService,
        NotificationWorkerHealthService,
        NotificationWorkerAdmissionService,
      ]) {
        expect(worker.get(provider, { strict: true })).toBeInstanceOf(provider);
        expect(modules.filter((module) => module.providers.has(provider))).toHaveLength(1);
      }
      expect(Object.values(context.get(NotificationWorkerHealthService).snapshot())).toHaveLength(
        3,
      );
      for (const snapshot of Object.values(
        context.get(NotificationWorkerHealthService).snapshot(),
      )) {
        expect(snapshot).toMatchObject({ enabled: false, phase: 'disabled', heartbeatAgeMs: null });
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

describe('Independent API and Worker role compositions (BW-R04)', () => {
  it('rejects both independent role factories before provider initialization outside tests', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      await expect(ApiOnlyModule.forCompositionCheck()).rejects.toThrow(
        'Role composition check requires NODE_ENV=test',
      );
      await expect(WorkerModule.forRoleCompositionCheck()).rejects.toThrow(
        'Role composition check requires NODE_ENV=test',
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps the two API maintenance schedules and three worker schedules mutually exclusive', async () => {
    useTestDatabase();
    const directory = await mkdtemp(join(tmpdir(), 'ovranto-role-composition-'));
    vi.stubEnv('AVATAR_STORAGE_DIR', directory);
    let api: INestApplicationContext | undefined;
    let worker: INestApplicationContext | undefined;
    let apiRegistry: SchedulerRegistry | undefined;
    let workerRegistry: SchedulerRegistry | undefined;
    try {
      const http = await NestFactory.create(await ApiOnlyModule.forCompositionCheck(), {
        logger: false,
        abortOnError: false,
      });
      api = http;
      enableUriVersioning(http);
      await http.init();
      apiRegistry = api.get<SchedulerRegistry>(SchedulerRegistry);
      worker = await NestFactory.createApplicationContext(
        await WorkerModule.forRoleCompositionCheck(),
        { logger: false, abortOnError: false },
      );
      workerRegistry = worker.get<SchedulerRegistry>(SchedulerRegistry);
      const apiJobs = [...apiRegistry.getCronJobs().values()];
      const workerJobs = [...workerRegistry.getCronJobs().values()];
      expect(apiJobs.map((job) => String(job.cronTime.source)).sort()).toEqual(
        [CronExpression.EVERY_DAY_AT_3AM, '0 4 * * *'].sort(),
      );
      expect(workerJobs.map((job) => String(job.cronTime.source)).sort()).toEqual(
        ['*/15 * * * * *', '*/15 * * * * *', '0 */15 * * * *'].sort(),
      );
      expect(apiJobs.every((job) => job.cronTime.timeZone === 'Europe/Kyiv')).toBe(true);
      expect([...apiJobs, ...workerJobs].every((job) => job.waitForCompletion)).toBe(true);
      for (const registry of [apiRegistry, workerRegistry]) {
        expect(registry.getIntervals()).toHaveLength(0);
        expect(registry.getTimeouts()).toHaveLength(0);
      }
      for (const provider of [TokenCleanupService, AvatarOrphanCleanupService]) {
        expect(api.get(provider)).toBeInstanceOf(provider);
        expect(() => worker?.get(provider)).toThrow();
      }
      for (const provider of [
        OutboxDispatchService,
        NotificationEmailDispatchService,
        NotificationRetentionService,
        NotificationWorkerHealthService,
        NotificationWorkerAdmissionService,
      ]) {
        expect(worker.get(provider)).toBeInstanceOf(provider);
        expect(() => api?.get(provider)).toThrow();
      }
      expectWorkerAuthorizationIsolation(worker);
      expect(api.get(AuthorizationService)).toBeInstanceOf(AuthorizationService);
      expect(api.get(AuthenticationRegistry)).toBeInstanceOf(AuthenticationRegistry);
      expect(
        [...api.get(ModulesContainer).values()].some(
          (module) => module.metatype === ApiAuthorizationModule,
        ),
      ).toBe(true);
      expect(
        [...api.get(ModulesContainer).values()].some(
          (m) => m.metatype === NotificationWorkerModule,
        ),
      ).toBe(false);
      const apiMetrics = api.get(NotificationWorkerMetricsRegistry);
      const workerMetrics = worker.get(NotificationWorkerMetricsRegistry);
      expect(apiMetrics).not.toBe(workerMetrics);
      expect(apiMetrics.render()).not.toContain('gym_api_notification_worker_phase{');
      expect(apiMetrics.render()).not.toContain('gym_api_notification_worker_admission_');
      expect(workerMetrics.render()).toContain(
        'gym_api_notification_worker_admission_snapshot_success 1',
      );
      expect(workerMetrics.render()).toContain('gym_api_notification_worker_admission_active 0');
      expect(workerMetrics.render()).toContain(
        'gym_api_notification_worker_lifecycle_snapshot_success 1',
      );
      expect(workerMetrics.render()).toContain(
        'gym_api_notification_worker_phase{worker="retention",phase="disabled"} 1',
      );
      expect(workerMetrics.render()).not.toContain(
        'gym_api_notification_worker_heartbeat_age_seconds{',
      );
      const canonical: unknown = JSON.parse(
        readFileSync(new URL('../../../openapi/openapi.json', import.meta.url), 'utf8'),
      );
      expect(createOpenApiDocument(http)).toEqual(canonical);
      // No listener is started. Separate pools connect to the same disposable database.
      expect(api.get(PrismaService)).not.toBe(worker.get(PrismaService));
      for (const context of [api, worker]) {
        expect(await context.get(PrismaService).$queryRaw`SELECT 1 AS ready`).toEqual([
          { ready: 1 },
        ]);
        const config = context.get(ConfigService);
        expect(config.get('NOTIFICATION_DISPATCH_ENABLED')).toBe(false);
        expect(config.get('NOTIFICATION_EMAIL_ENABLED')).toBe(false);
        expect(config.get('NOTIFICATION_RETENTION_MODE')).toBe('off');
      }
    } finally {
      try {
        await worker?.close();
      } finally {
        try {
          await api?.close();
        } finally {
          vi.unstubAllEnvs();
          await rm(directory, { recursive: true, force: true });
        }
      }
    }
    expect(apiRegistry?.getCronJobs().size).toBe(0);
    expect(workerRegistry?.getCronJobs().size).toBe(0);
  }, 30_000);
});

function deferredShutdownGate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('Notification worker shutdown (BW-R04)', () => {
  it('awaits active work and a real database query before disconnecting the pool', async () => {
    useTestDatabase();
    vi.stubEnv('NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES', '1');
    let context: INestApplicationContext;
    try {
      context = await NestFactory.createApplicationContext(
        await WorkerModule.forCompositionCheck(),
        { logger: false, abortOnError: false },
      );
    } finally {
      vi.unstubAllEnvs();
    }
    const admission = context.get(NotificationWorkerAdmissionService);
    expect(admission.snapshot()).toEqual({ limit: 1, active: 0, waiting: 0 });
    const outbox = context.get(OutboxDispatchService);
    const claim = vi.spyOn(context.get(OutboxDispatchRepository), 'claim').mockResolvedValue(null);
    const prisma = context.get(PrismaService);
    const disconnect = vi.spyOn(prisma, '$disconnect');
    const repository = context.get(NotificationRetentionRepository);
    const retention = context.get(NotificationRetentionService);
    const config = context.get(ConfigService);
    const originalGet = config.get.bind(config);
    const get = vi
      .spyOn(config, 'get')
      .mockImplementation((key) =>
        key === 'NOTIFICATION_RETENTION_MODE'
          ? 'preview'
          : key === 'NOTIFICATION_DISPATCH_ENABLED'
            ? true
            : originalGet(key),
      );
    const admitted = deferredShutdownGate();
    const release = deferredShutdownGate();
    const queried = vi.fn();
    // In-memory admission override for a mocked repository only; no real
    // retention mutation, SMTP, scheduled jobs or persisted flag change.
    const run = vi.spyOn(repository, 'run').mockImplementation(async () => {
      admitted.resolve();
      await release.promise;
      expect(await prisma.$queryRaw`SELECT 1 AS ready`).toEqual([{ ready: 1 }]);
      queried();
      return { mode: 'preview', acquired: true, inbox: 0, email: 0 };
    });
    const destroy = vi.spyOn(retention, 'onModuleDestroy');
    const batch = retention.cleanup();
    let closing: Promise<void> | undefined;
    let queued: Promise<void> | undefined;
    try {
      await admitted.promise;
      queued = outbox.dispatch();
      await vi.waitFor(() =>
        expect(admission.snapshot()).toEqual({ limit: 1, active: 1, waiting: 1 }),
      );
      expect(claim).not.toHaveBeenCalled();
      expect(outbox.getHealth().heartbeatAgeMs).toBeNull();
      const metrics = context.get(NotificationWorkerMetricsRegistry);
      expect(metrics.render()).toContain('gym_api_notification_worker_admission_waiting 1');
      expect(metrics.render()).toContain('gym_api_notification_worker_admission_saturated 1');
      closing = context.close();
      await vi.waitFor(() => expect(destroy).toHaveBeenCalledOnce());
      expect(disconnect).not.toHaveBeenCalled();
      await queued;
      expect(admission.snapshot()).toEqual({ limit: 1, active: 1, waiting: 0 });
      expect(metrics.render()).toContain(
        'gym_api_notification_worker_admission_requests_total{worker="outbox",outcome="cancelled"} 1',
      );
      expect(metrics.render()).not.toContain(
        'gym_api_notification_worker_admission_pending_age_seconds{',
      );
      expect(claim).not.toHaveBeenCalled();
      await retention.cleanup();
      expect(run).toHaveBeenCalledOnce();
      expect(queried).not.toHaveBeenCalled();
    } finally {
      release.resolve();
      try {
        await batch;
        await queued;
        await (closing ?? context.close());
      } finally {
        get.mockRestore();
        run.mockRestore();
        destroy.mockRestore();
        claim.mockRestore();
      }
    }
    expect(queried).toHaveBeenCalledOnce();
    expect(admission.snapshot()).toEqual({ limit: 1, active: 0, waiting: 0 });
    expect(disconnect).toHaveBeenCalledOnce();
    expect(queried.mock.invocationCallOrder[0]).toBeLessThan(
      disconnect.mock.invocationCallOrder[0]!,
    );
  }, 10_000);
});
