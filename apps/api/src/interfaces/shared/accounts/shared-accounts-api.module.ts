import { Module } from '@nestjs/common';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { AccountOwnerAuthorizationPolicy } from './policies/account-owner-authorization.policy.js';

import { AccountsModule } from '#core/accounts/accounts.module';
import { UsersController } from './controllers/users.controller.js';

@Module({
  imports: [AccountsModule, ApiAuthorizationModule],
  providers: [AccountOwnerAuthorizationPolicy],
  controllers: [UsersController],
})
export class SharedAccountsApiModule {}
