import { AuthorizationModule } from '@nestjs/authorization';
import { Module } from '@nestjs/common';

import { resolveHttpAuthorizationPrincipal } from './http-authorization-principal.js';

/**
 * AUTHZ04 explicit HTTP opt-in through AdminAccountsApiModule.
 * Even with globalGuard false, the vendor module registers an APP_INTERCEPTOR;
 * keep regression coverage for untouched HTTP handlers. Worker composition
 * does not import this module. Feature policies opt in after authentication.
 */
@Module({
  imports: [
    AuthorizationModule.forRoot({
      isGlobal: false,
      globalGuard: false,
      getUser: resolveHttpAuthorizationPrincipal,
    }),
  ],
  exports: [AuthorizationModule],
})
export class ApiAuthorizationModule {}
