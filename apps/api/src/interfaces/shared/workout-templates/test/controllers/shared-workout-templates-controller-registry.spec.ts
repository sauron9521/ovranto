import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TemplateLibraryAuthorizationPolicy } from '../../policies/template-library-authorization.policy.js';
import { TemplateSharesController } from '../../controllers/template-shares.controller.js';
import { WorkoutTemplatesController } from '../../controllers/workout-templates.controller.js';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { SharedWorkoutTemplatesApiModule } from '../../shared-workout-templates-api.module.js';
import { TemplateFoldersController } from '../../controllers/template-folders.controller.js';
import { WorkoutTemplatesModule } from '#core/workout-templates/workout-templates.module';
describe('Workout templates HTTP composition', () => {
  it('registers the controller only in its shared adapter', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, SharedWorkoutTemplatesApiModule),
    ).toEqual([TemplateFoldersController, WorkoutTemplatesController, TemplateSharesController]);
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, SharedWorkoutTemplatesApiModule)).toEqual([
      WorkoutTemplatesModule,
      ApiAuthorizationModule,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, SharedWorkoutTemplatesApiModule)).toEqual(
      [TemplateLibraryAuthorizationPolicy],
    );
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, WorkoutTemplatesModule)).toEqual([]);
  });
});
