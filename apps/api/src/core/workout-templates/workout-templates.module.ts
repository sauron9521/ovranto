import { WorkoutTemplatesRepository } from './repositories/workout-templates.repository.js';
import { WorkoutTemplatesService } from './services/workout-templates.service.js';
import { Module } from '@nestjs/common';
import { AccountsModule } from '#core/accounts/accounts.module';
import { TemplateFoldersRepository } from './repositories/template-folders.repository.js';
import { TemplateFoldersService } from './services/template-folders.service.js';

@Module({
  imports: [AccountsModule],
  providers: [
    TemplateFoldersRepository,
    TemplateFoldersService,
    WorkoutTemplatesRepository,
    WorkoutTemplatesService,
  ],
  controllers: [],
  exports: [TemplateFoldersService, WorkoutTemplatesService],
})
export class WorkoutTemplatesModule {}
