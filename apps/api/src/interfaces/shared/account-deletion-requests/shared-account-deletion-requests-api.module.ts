import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { DeletionRequestOwnerAuthorizationPolicy } from './policies/deletion-request-owner-authorization.policy.js';
import { AccountDeletionRequestsModule } from '#core/account-deletion-requests/account-deletion-requests.module';
import { AccountDeletionRequestsController } from './controllers/account-deletion-requests.controller.js';

@Module({
  imports: [AccountDeletionRequestsModule, ApiAuthorizationModule],
  providers: [DeletionRequestOwnerAuthorizationPolicy],
  controllers: [AccountDeletionRequestsController],
})
export class SharedAccountDeletionRequestsApiModule {}
