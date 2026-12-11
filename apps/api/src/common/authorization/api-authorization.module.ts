import { AuthorizationModule } from '@nestjs/authorization';
import { Module } from '@nestjs/common';

import { readOrdinaryAuthorizationPrincipal } from './http-authorization-principal.js';

/**
 * AUTHZ03 foundation. Intentionally not imported by AppModule, WorkerModule
 * or the shared HTTP composition yet. Even with globalGuard false, the vendor
 * module registers an APP_INTERCEPTOR; activation needs real-app parity review.
 * Feature-owned policies must opt in explicitly after authentication.
 */
@Module({
  imports: [
    AuthorizationModule.forRoot({
      isGlobal: false,
      globalGuard: false,
      getUser: readOrdinaryAuthorizationPrincipal,
    }),
  ],
  exports: [AuthorizationModule],
})
export class ApiAuthorizationModule {}
