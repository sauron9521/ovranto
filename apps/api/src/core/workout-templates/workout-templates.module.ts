import { TemplateSharesRepository } from './repositories/template-shares.repository.js';
import { TemplateSharesService } from './services/template-shares.service.js';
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
    TemplateSharesRepository,
    TemplateSharesService,
  ],
  controllers: [],
  exports: [TemplateFoldersService, WorkoutTemplatesService, TemplateSharesService],
})
export class WorkoutTemplatesModule {}
