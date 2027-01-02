import type { FactoryProvider } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AdminSessionFacade } from '#core/authentication/public-api';

export const ADMIN_BROWSER_TOTP = Symbol('ADMIN_BROWSER_TOTP');

export type AdminBrowserTotp = (
  code: string,
  request: Pick<Request, 'headers' | 'method'>,
  response: Pick<Response, 'append'>,
) => Promise<{ mfaRequired: boolean } | null>;

export const legacyAdminBrowserTotpProvider: FactoryProvider<AdminBrowserTotp> = {
  provide: ADMIN_BROWSER_TOTP,
  inject: [AdminSessionFacade],
  useFactory:
    (sessions: AdminSessionFacade): AdminBrowserTotp =>
    (code, request, response) =>
      sessions.completeTotp(code, request, response),
};
