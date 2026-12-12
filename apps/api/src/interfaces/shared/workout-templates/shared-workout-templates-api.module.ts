import { TemplateSharesController } from './controllers/template-shares.controller.js';
import { WorkoutTemplatesController } from './controllers/workout-templates.controller.js';
import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TemplateLibraryAuthorizationPolicy } from './policies/template-library-authorization.policy.js';
import { WorkoutTemplatesModule } from '#core/workout-templates/workout-templates.module';
import { TemplateFoldersController } from './controllers/template-folders.controller.js';
@Module({
  imports: [WorkoutTemplatesModule, ApiAuthorizationModule],
  providers: [TemplateLibraryAuthorizationPolicy],
  controllers: [TemplateFoldersController, WorkoutTemplatesController, TemplateSharesController],
})
export class SharedWorkoutTemplatesApiModule {}
