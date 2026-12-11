import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

import { readHttpAuthorizationPrincipal } from './http-authorization-principal.js';

/** For authenticated opt-in handlers that must authorize after parameter validation. */
export const CurrentAuthorizationPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => readHttpAuthorizationPrincipal(context),
);
