import type { ExistingProvider } from '@nestjs/common';
import { AdminSignInService } from '#core/authentication/public-api';

export const ADMIN_BROWSER_SIGN_IN = Symbol('ADMIN_BROWSER_SIGN_IN');
export type AdminBrowserSignIn = Pick<AdminSignInService, 'signIn'>;

export const legacyAdminBrowserSignInProvider: ExistingProvider<AdminBrowserSignIn> = {
  provide: ADMIN_BROWSER_SIGN_IN,
  useExisting: AdminSignInService,
};
