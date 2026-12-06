import { describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import type { AdminSessionFacade } from '#core/authentication/public-api';
import {
  legacyAdminBrowserSignOutProvider,
  type AdminBrowserSignOut,
} from '../../admin-browser-sign-out.provider.js';
import { AdminSessionsController } from '../../controllers/admin-sessions.controller.js';

describe('AdminSessionsController', () => {
  const makeController = () => {
    const adminSessions = { revokeAll: vi.fn(), signOut: vi.fn() };
    const signOut = vi.fn<AdminBrowserSignOut>();
    const request = { headers: {}, method: 'POST' } as never;
    const response = { append: vi.fn() } as never;
    const facade = adminSessions as unknown as AdminSessionFacade;
    const controller = new AdminSessionsController(facade, signOut);
    return { controller, adminSessions, facade, signOut, request, response };
  };

  it('returns only minimal principal details after an admin-purpose guard', () => {
    const { controller } = makeController();
    expect(controller.adminSession('operator-id')).toEqual({ id: 'operator-id', role: 'ADMIN' });
  });

  it('delegates admin revocation to the scoped command for the current principal', async () => {
    const { controller, adminSessions, signOut, request, response } = makeController();
    adminSessions.revokeAll.mockResolvedValue(undefined);
    await expect(
      controller.revokeAdminSessions('operator-id', request, response),
    ).resolves.toBeUndefined();
    expect(adminSessions.revokeAll).toHaveBeenCalledExactlyOnceWith(
      'operator-id',
      request,
      response,
    );
    expect(adminSessions.signOut).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('propagates scoped revocation errors without ordinary or duplicate sign-out', async () => {
    const { controller, adminSessions, request, response } = makeController();
    adminSessions.revokeAll.mockRejectedValueOnce(
      new Error('Admin revocation storage unavailable'),
    );
    await expect(controller.revokeAdminSessions('operator-id', request, response)).rejects.toThrow(
      'Admin revocation storage unavailable',
    );
    expect(adminSessions.signOut).not.toHaveBeenCalled();
  });

  it('delegates sign-out to the selected browser command', async () => {
    const { controller, adminSessions, signOut, request, response } = makeController();
    signOut.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new UnauthorizedException());
    await expect(controller.adminSignOut(request, response)).resolves.toBeUndefined();
    await expect(controller.adminSignOut(request, response)).rejects.toThrow(UnauthorizedException);
    expect(signOut.mock.calls).toEqual([
      [request, response],
      [request, response],
    ]);
    expect(adminSessions.signOut).not.toHaveBeenCalled();
    expect(adminSessions.revokeAll).not.toHaveBeenCalled();
  });

  it('preserves the existing 401 response when the legacy facade finds no session', async () => {
    const { adminSessions, facade, request, response } = makeController();
    const signOut = await legacyAdminBrowserSignOutProvider.useFactory(facade);
    adminSessions.signOut.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await expect(signOut(request, response)).resolves.toBeUndefined();
    await expect(signOut(request, response)).rejects.toThrow(UnauthorizedException);
    expect(adminSessions.signOut.mock.calls).toEqual([
      [request, response],
      [request, response],
    ]);
  });
});
