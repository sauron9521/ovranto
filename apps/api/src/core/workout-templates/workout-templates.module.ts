import { Module } from '@nestjs/common';
import { AccountsModule } from '#core/accounts/accounts.module';
import { TemplateFoldersRepository } from './repositories/template-folders.repository.js';
import { TemplateFoldersService } from './services/template-folders.service.js';

@Module({
  imports: [AccountsModule],
  providers: [TemplateFoldersRepository, TemplateFoldersService],
  controllers: [],
  exports: [TemplateFoldersService],
})
export class WorkoutTemplatesModule {}
