import { join } from 'node:path';

import { Module, type DynamicModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { MailModule } from '@nestjs/mail';

import type { AppConfigService } from '#common/config/app-config.types';
import { createRoleCompositionConfig } from '#common/config/role-composition.config';
import { createMailOptions } from '#common/config/mail.config';
import { NotificationWorkerModule } from '#core/notifications/notification-worker.module';
import { PrismaModule } from '#infra/database/index';

@Module({})
export class WorkerModule {
  static async forCompositionCheck(): Promise<DynamicModule> {
    // Validate the explicit fixture environment before initializing providers.
    // Do not read local .env files or import the HTTP AppModule.
    const config = await createRoleCompositionConfig();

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
        // The compiled one-shot entrypoint never schedules jobs.
      ],
    };
  }

  /** Test-only schedule registration; the same fail-closed environment is required. */
  static async forRoleCompositionCheck(): Promise<DynamicModule> {
    const composition = await WorkerModule.forCompositionCheck();
    return {
      ...composition,
      imports: [...(composition.imports ?? []), ScheduleModule.forRoot()],
    };
  }
}
