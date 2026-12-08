import {
  Module,
  type DynamicModule,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';

import { createRoleCompositionConfig } from '#common/config/role-composition.config';
import { HttpMetricsController } from '#common/http-metrics/http-metrics.controller';
import {
  configureHttpMiddleware,
  createHttpImports,
  createHttpProviders,
} from './http-composition.js';

/** Independent HTTP role evidence only; no production entrypoint selects it. */
@Module({})
export class ApiOnlyModule implements NestModule {
  static async forCompositionCheck(): Promise<DynamicModule> {
    const config = await createRoleCompositionConfig();
    return {
      module: ApiOnlyModule,
      imports: createHttpImports(config),
      controllers: [HttpMetricsController],
      providers: createHttpProviders(),
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    configureHttpMiddleware(consumer);
  }
}
