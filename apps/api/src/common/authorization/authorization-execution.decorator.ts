import { SetMetadata } from '@nestjs/common';

export const AUTHORIZATION_EXECUTION = Symbol('ovranto:authorization-execution');

export type PostValidationAuthorizationIdentity =
  'ordinary-strict' | 'ordinary-owner' | 'ordinary-actor' | 'admin';

/**
 * Declares an existing explicit policy execution inside the handler after
 * request validation. This is inventory metadata only: not a guard, grant,
 * authentication bypass, or permission to omit the handler policy.
 */
export const AuthorizeAfterValidation = (identity: PostValidationAuthorizationIdentity) =>
  SetMetadata(AUTHORIZATION_EXECUTION, identity);
