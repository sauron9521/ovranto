import { UnauthorizedException, type FactoryProvider } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AdminSessionFacade } from '#core/authentication/public-api';

export const ADMIN_BROWSER_SIGN_OUT = Symbol('ADMIN_BROWSER_SIGN_OUT');

export type AdminBrowserSignOut = (request: Request, response: Response) => Promise<void>;

export const legacyAdminBrowserSignOutProvider: FactoryProvider<AdminBrowserSignOut> = {
  provide: ADMIN_BROWSER_SIGN_OUT,
  inject: [AdminSessionFacade],
  useFactory:
    (sessions: AdminSessionFacade): AdminBrowserSignOut =>
    async (request, response) => {
      if (!(await sessions.signOut(request, response))) {
        throw new UnauthorizedException();
      }
    },
};
