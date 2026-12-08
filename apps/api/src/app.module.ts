import { join } from 'node:path';

import { AuthenticationModule } from '@nestjs/authentication';
import { MiddlewareConsumer, Module, RequestMethod } from '@nestjs/common';
import type { NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { MailModule } from '@nestjs/mail';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { ApiExceptionFilter } from '#common/filters/api-exception.filter';
import { AdminAuditModule } from '#common/audit/admin-audit.module';
import { AthleteApiModule } from '#interfaces/athlete/athlete-api.module';
import { AdminApiModule } from '#interfaces/admin/admin-api.module';
import { TrainerApiModule } from '#interfaces/trainer/trainer-api.module';
import { SharedApiModule } from '#interfaces/shared/shared-api.module';
import { PublicApiModule } from '#interfaces/public/public-api.module';
import { RolesGuard } from '#common/guards/roles.guard';
import { PermissionsGuard } from '#common/rbac/permissions.guard';
import { RequestContextMiddleware } from '#common/request-context/request-context.middleware';
import { NotificationWorkerMetricsModule } from '#common/http-metrics/notification-worker-metrics.module';
import { NotificationQueueMetricsService } from '#common/http-metrics/notification-queue-metrics.service';
import { HttpMetricsRegistry } from '#common/http-metrics/http-metrics.registry';
import { HttpMetricsController } from '#common/http-metrics/http-metrics.controller';
import { DistributedThrottlerStorage } from '#common/rate-limit/distributed-throttler.storage';
import { RateLimitStorageModule } from '#common/rate-limit/rate-limit-storage.module';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import { AuthNoStoreMiddleware } from '#core/authentication/public-api';
import { PrivateApiNoStoreMiddleware } from '#common/http/private-api-no-store.middleware';
import type { AppConfigService } from '#common/config/app-config.types';
import { validateEnv } from '#common/config/env.validation';
import { createMailOptions } from '#common/config/mail.config';
import { getSessionTrustedOrigins } from '#common/config/http.config';
import { PrismaModule } from '#infra/database/index';
import { HealthModule } from '#infra/health/health.module';
import { NotificationWorkerModule } from '#core/notifications/notification-worker.module';

@Module({
  imports: [
    AdminAuditModule,
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfigService) => ({
        accessToken: {
          key: config.getOrThrow('JWT_SECRET'),
          issuer: config.getOrThrow('JWT_ISSUER'),
          audience: 'mobile-app',
          ttl: '15m',
        },
        session: {
          absoluteTtl: '7d',
          idleTtl: '1d',
          trustedOrigins: getSessionTrustedOrigins(
            config.getOrThrow('APP_URL'),
            config.get('ADMIN_APP_URL'),
            config.get('TRAINER_APP_URL'),
          ),
        },
        emailVerification: {
          url: `${config.getOrThrow('APP_URL')}/verify-email`,
        },
        passwordReset: {
          url: `${config.getOrThrow('APP_URL')}/reset-password`,
        },
      }),
    }),
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    MailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfigService) =>
        createMailOptions(
          {
            NODE_ENV: config.getOrThrow('NODE_ENV'),
            SMTP_URL: config.get('SMTP_URL'),
            SMTP_RECIPIENT_ALLOWLIST: config.get('SMTP_RECIPIENT_ALLOWLIST'),
            MAIL_FROM: config.get('MAIL_FROM'),
          },
          join(import.meta.dirname, 'mail/templates'),
        ),
    }),
    PrismaModule,
    NotificationWorkerMetricsModule,
    HealthModule,
    ThrottlerModule.forRootAsync({
      imports: [RateLimitStorageModule],
      inject: [DistributedThrottlerStorage],
      useFactory: (storage: DistributedThrottlerStorage) => ({
        throttlers: [{ ...RATE_LIMIT_POLICIES.global }],
        storage,
      }),
    }),
    ScheduleModule.forRoot(),
    NotificationWorkerModule,
    AdminApiModule,
    SharedApiModule,
    PublicApiModule,
    AthleteApiModule,
    TrainerApiModule,
  ],
  controllers: [HttpMetricsController],
  providers: [
    HttpMetricsRegistry,
    NotificationQueueMetricsService,
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    {
      provide: APP_GUARD,
      useExisting: ThrottlerGuard,
    },
    ThrottlerGuard,
    {
      provide: APP_GUARD,
      useExisting: RolesGuard,
    },
    RolesGuard,
    { provide: APP_GUARD, useExisting: PermissionsGuard },
    PermissionsGuard,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Express 5/path-to-regexp named wildcard, including the root route.
    consumer
      .apply(RequestContextMiddleware, AuthNoStoreMiddleware, PrivateApiNoStoreMiddleware)
      .forRoutes({
        path: '{*splat}',
        method: RequestMethod.ALL,
      });
  }
}
