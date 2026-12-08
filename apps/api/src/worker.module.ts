import { join } from 'node:path';

import { Module, type DynamicModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MailModule } from '@nestjs/mail';

import type { AppConfigService } from '#common/config/app-config.types';
import { validateEnv } from '#common/config/env.validation';
import { createMailOptions } from '#common/config/mail.config';
import { NotificationWorkerModule } from '#core/notifications/notification-worker.module';
import { PrismaModule } from '#infra/database/index';

/** Composition evidence only: a real worker role is not authorized yet. */
export function validateWorkerCompositionEnv(input: Record<string, unknown>) {
  if (input.NODE_ENV !== 'test') {
    throw new Error('Worker composition check requires NODE_ENV=test');
  }
  const env = validateEnv(input);
  if (
    env.DATABASE_URL !== input.TEST_DATABASE_URL ||
    !decodeURIComponent(new URL(env.DATABASE_URL).pathname.slice(1)).toLowerCase().endsWith('_test')
  ) {
    throw new Error('Worker composition check requires an explicit matching test database');
  }
  if (
    env.NOTIFICATION_DISPATCH_ENABLED ||
    env.NOTIFICATION_EMAIL_ENABLED ||
    env.NOTIFICATION_RETENTION_MODE !== 'off'
  ) {
    throw new Error('Worker composition check requires all notification jobs disabled');
  }
  return env;
}

@Module({})
export class WorkerModule {
  static async forCompositionCheck(): Promise<DynamicModule> {
    // Validate the explicit fixture environment before initializing providers.
    // Do not read local .env files or import the HTTP AppModule.
    const config = await ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      validate: validateWorkerCompositionEnv,
    });

    return {
      module: WorkerModule,
      imports: [
        config,
        MailModule.forRootAsync({
          inject: [ConfigService],
          useFactory: (env: AppConfigService) =>
            createMailOptions(
              {
                NODE_ENV: env.getOrThrow('NODE_ENV'),
                SMTP_URL: env.get('SMTP_URL'),
                SMTP_RECIPIENT_ALLOWLIST: env.get('SMTP_RECIPIENT_ALLOWLIST'),
                MAIL_FROM: env.get('MAIL_FROM'),
              },
              join(import.meta.dirname, 'mail/templates'),
            ),
        }),
        PrismaModule,
        NotificationWorkerModule,
        // No ScheduleModule: independent scheduling/role handover is a later gate.
      ],
    };
  }
}
