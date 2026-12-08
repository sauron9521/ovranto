import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AdminSessionFacade } from '#core/authentication/public-api';
import {
  legacyAdminBrowserSignOutProvider,
  type AdminBrowserSignOut,
} from '../../admin-browser-sign-out.provider.js';
import { AdminSignOutController } from '../../controllers/admin-sign-out.controller.js';

describe('AdminSignOutController', () => {
  const request = { headers: {}, method: 'POST' } as never;
  const response = { append: vi.fn() } as never;

  it('delegates sign-out to the selected browser command', async () => {
    const signOut = vi.fn<AdminBrowserSignOut>();
    const controller = new AdminSignOutController(signOut);
    signOut.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new UnauthorizedException());
    await expect(controller.adminSignOut(request, response)).resolves.toBeUndefined();
    await expect(controller.adminSignOut(request, response)).rejects.toThrow(UnauthorizedException);
    expect(signOut.mock.calls).toEqual([
      [request, response],
      [request, response],
    ]);
  });

  it('preserves the existing 401 response when the legacy facade finds no session', async () => {
    const signOut = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const facade = { signOut } as unknown as AdminSessionFacade;
    const command = await legacyAdminBrowserSignOutProvider.useFactory(facade);

    await expect(command(request, response)).resolves.toBeUndefined();
    await expect(command(request, response)).rejects.toThrow(UnauthorizedException);
    expect(signOut.mock.calls).toEqual([
      [request, response],
      [request, response],
    ]);
  });
});
