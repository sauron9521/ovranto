import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { WorkerModule } from './worker.module.js';

// One-shot composition check, not a deployable worker or a new start command.
const context = await NestFactory.createApplicationContext(
  await WorkerModule.forCompositionCheck(),
  { abortOnError: false },
);
await context.close();
Logger.log('Worker composition check completed; no jobs scheduled', 'WorkerBootstrap');
