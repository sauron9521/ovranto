import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import type { SessionRecord, SessionService, SignInService } from '@nestjs/authentication';
import { SessionsController } from '../../controllers/sessions.controller.js';

describe('SessionsController', () => {
  const makeController = () => {
    const sessionService = {
      list: vi.fn(),
      revoke: vi.fn(),
    };
    const signInService = {
      signOutEverywhere: vi.fn(),
    };
    const controller = new SessionsController(
      sessionService as unknown as SessionService,
      signInService as unknown as SignInService,
      { authorize: vi.fn().mockResolvedValue(undefined) } as never,
    );
    return {
      controller,
      sessionService,
      signInService,
    };
  };

  it('lists only safe session fields and marks the current session', async () => {
    const { controller, sessionService } = makeController();
    const current = {
      id: 'session-current',
      userId: 'f09d7567-626e-45d8-99f1-829ce4204fbd',
      createdAt: new Date('2026-10-30T10:00:00.000Z'),
      expiresAt: new Date('2026-11-06T10:00:00.000Z'),
      lastActiveAt: new Date('2026-10-30T10:30:00.000Z'),
      metadata: { userAgent: 'Test browser', ip: '192.0.2.1' },
    } as SessionRecord;
    const other = {
      ...current,
      id: 'session-other',
      metadata: null,
    } as unknown as SessionRecord;
    sessionService.list.mockResolvedValue([current, other]);

    await expect(controller.list('f09d7567-626e-45d8-99f1-829ce4204fbd', current)).resolves.toEqual(
      [
        {
          id: 'session-current',
          createdAt: current.createdAt,
          lastActiveAt: current.lastActiveAt,
          userAgent: 'Test browser',
          current: true,
        },
        {
          id: 'session-other',
          createdAt: other.createdAt,
          lastActiveAt: other.lastActiveAt,
          userAgent: null,
          current: false,
        },
      ],
    );
    expect(sessionService.list).toHaveBeenCalledWith('f09d7567-626e-45d8-99f1-829ce4204fbd');
  });

  it('marks every session as non-current for JWT-only authentication', async () => {
    const { controller, sessionService } = makeController();
    const record = {
      id: 'session-one',
      userId: 'f09d7567-626e-45d8-99f1-829ce4204fbd',
      createdAt: new Date('2026-11-10T10:00:00.000Z'),
      expiresAt: new Date('2026-11-17T10:00:00.000Z'),
      lastActiveAt: new Date('2026-11-10T10:10:00.000Z'),
      metadata: {
        userAgent: 'Browser A',
        ip: '192.0.2.2',
        authSecret: 'must-not-leak',
      },
    } as SessionRecord;
    sessionService.list.mockResolvedValue([record]);

    await expect(
      controller.list('f09d7567-626e-45d8-99f1-829ce4204fbd', undefined),
    ).resolves.toEqual([
      {
        id: record.id,
        createdAt: record.createdAt,
        lastActiveAt: record.lastActiveAt,
        userAgent: 'Browser A',
        current: false,
      },
    ]);
    expect(sessionService.list).toHaveBeenCalledExactlyOnceWith(
      'f09d7567-626e-45d8-99f1-829ce4204fbd',
    );
  });

  it('revokes a session scoped to the authenticated user', async () => {
    const { controller, sessionService } = makeController();
    sessionService.revoke.mockResolvedValue(true);

    await expect(
      controller.revoke('f09d7567-626e-45d8-99f1-829ce4204fbd', 'session-2'),
    ).resolves.toBeUndefined();
    expect(sessionService.revoke).toHaveBeenCalledWith('session-2', {
      userId: 'f09d7567-626e-45d8-99f1-829ce4204fbd',
    });
  });

  it('returns not found for a session that does not belong to the user', async () => {
    const { controller, sessionService } = makeController();
    sessionService.revoke.mockResolvedValue(false);

    await expect(
      controller.revoke('f09d7567-626e-45d8-99f1-829ce4204fbd', 'someone-elses-session'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('signs the user out everywhere', async () => {
    const { controller, signInService } = makeController();

    await expect(
      controller.signOutEverywhere('f09d7567-626e-45d8-99f1-829ce4204fbd'),
    ).resolves.toBeUndefined();
    expect(signInService.signOutEverywhere).toHaveBeenCalledWith(
      'f09d7567-626e-45d8-99f1-829ce4204fbd',
    );
  });
});
