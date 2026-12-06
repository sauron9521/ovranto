import { WorkoutTemplatesController } from './controllers/workout-templates.controller.js';
import { Module } from '@nestjs/common';
import { WorkoutTemplatesModule } from '#core/workout-templates/workout-templates.module';
import { TemplateFoldersController } from './controllers/template-folders.controller.js';
@Module({
  imports: [WorkoutTemplatesModule],
  controllers: [TemplateFoldersController, WorkoutTemplatesController],
})
export class SharedWorkoutTemplatesApiModule {}
