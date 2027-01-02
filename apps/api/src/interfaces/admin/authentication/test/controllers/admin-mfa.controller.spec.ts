import { createHash } from 'node:crypto';
import { RequestMethod, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  VERSION_METADATA,
} from '@nestjs/common/constants';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { ADMIN_COOKIE_ROUTE } from '#common/auth/admin-cookie-route';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AuthNoStoreInterceptor, type AdminSessionFacade } from '#core/authentication/public-api';
import {
  ADMIN_BROWSER_TOTP,
  legacyAdminBrowserTotpProvider,
  type AdminBrowserTotp,
} from '../../admin-browser-totp.provider.js';
import { AdminMfaController } from '../../controllers/admin-mfa.controller.js';

describe('AdminMfaController', () => {
  const request = { headers: { origin: 'https://admin.example.test' }, method: 'POST' } as Request;
  const response = { append: vi.fn() } as unknown as Response;
  const body = { code: '001234' };

  it('delegates the exact TOTP string and request/response to the selected browser command', async () => {
    const complete = vi.fn<AdminBrowserTotp>().mockResolvedValue({ mfaRequired: false });
    const controller = new AdminMfaController(complete);

    await expect(controller.confirmTotp(body, request, response)).resolves.toEqual({
      mfaRequired: false,
    });
    expect(complete).toHaveBeenCalledExactlyOnceWith('001234', request, response);
  });

  it('rejects a missing challenge and propagates service failures without reporting success', async () => {
    const failure = new Error('Service unavailable');
    const complete = vi
      .fn<AdminBrowserTotp>()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(failure);
    const controller = new AdminMfaController(complete);

    await expect(controller.confirmTotp(body, request, response)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(controller.confirmTotp(body, request, response)).rejects.toBe(failure);
    expect(complete.mock.calls).toEqual([
      ['001234', request, response],
      ['001234', request, response],
    ]);
  });

  it('binds the legacy facade, preserving its exact proof result and arguments', async () => {
    const completeTotp = vi
      .fn()
      .mockResolvedValueOnce({ mfaRequired: false })
      .mockResolvedValueOnce(null);
    const facade = { completeTotp } as unknown as AdminSessionFacade;
    expect(legacyAdminBrowserTotpProvider.provide).toBe(ADMIN_BROWSER_TOTP);
    const command = await legacyAdminBrowserTotpProvider.useFactory(facade);

    await expect(command(body.code, request, response)).resolves.toEqual({ mfaRequired: false });
    await expect(command(body.code, request, response)).resolves.toBeNull();
    expect(completeTotp.mock.calls).toEqual([
      ['001234', request, response],
      ['001234', request, response],
    ]);
  });

  it('pins a public pre-authentication v1-only POST, origin guard, no-store and stable throttle', () => {
    const action = Object.getOwnPropertyDescriptor(
      AdminMfaController.prototype,
      'confirmTotp',
    )?.value;
    expect(Reflect.getMetadata(PATH_METADATA, AdminMfaController)).toBe('auth');
    expect(Reflect.getMetadata(PATH_METADATA, action)).toBe('admin-mfa/totp');
    expect(Reflect.getMetadata(METHOD_METADATA, action)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(VERSION_METADATA, action)).toBe('1');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, action)).toBe(200);
    expect(Reflect.getMetadata(Symbol.for('@nestjs/authentication:public'), action)).toBe(true);
    expect(Reflect.getMetadata(ADMIN_COOKIE_ROUTE, action)).toBeUndefined();
    expect(Reflect.getMetadata(GUARDS_METADATA, action)).toEqual([AdminOriginGuard]);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, action)).toContain(AuthNoStoreInterceptor);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', action)).toBe(3);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', action)).toBe(60_000);
    const key = Reflect.getMetadata('THROTTLER:KEY_GENERATORdefault', action);
    const context = {} as ExecutionContext;
    expect(key(context, '127.0.0.1', 'default')).toBe(
      createHash('sha256').update('AdminMfaController-confirmTotp-default-127.0.0.1').digest('hex'),
    );
  });
});
