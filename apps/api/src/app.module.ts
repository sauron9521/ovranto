import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { HttpMetricsController } from '#common/http-metrics/http-metrics.controller';
import { validateEnv } from '#common/config/env.validation';
import { NotificationWorkerModule } from '#core/notifications/notification-worker.module';
import {
  configureHttpMiddleware,
  createHttpImports,
  createHttpProviders,
} from './http-composition.js';

@Module({
  imports: [
    ...createHttpImports(ConfigModule.forRoot({ isGlobal: true, validate: validateEnv })),
    NotificationWorkerModule,
  ],
  controllers: [HttpMetricsController],
  providers: createHttpProviders(),
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    configureHttpMiddleware(consumer);
  }
}
