import {
  ForbiddenException,
  ServiceUnavailableException,
  type ExecutionContext,
} from '@nestjs/common';
import { AuthorizationGuard } from '@nestjs/authorization';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { AdminDashboardMetricsController } from '../../controllers/admin-dashboard-metrics.controller.js';
import { AdminDashboardMetricsGuard } from '../../controllers/admin-dashboard-metrics.guard.js';

const actor = { id: '11111111-1111-4111-8111-111111111111', role: 'ADMIN' as const };
const result = {
  window: { from: '2026-11-10T12:00:00.000Z', toExclusive: '2026-12-10T12:00:00.000Z' },
  registrations: { total: 0, active: 0, suspended: 0 },
  workouts: {
    created: { total: 0, planned: 0, inProgress: 0, completed: 0, cancelled: 0 },
    completedDuringWindow: 0,
  },
  workoutParticipants: { last24Hours: 0, last7Days: 0, last30Days: 0 },
};
const context = (user: unknown) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as unknown as ExecutionContext;

describe('Admin dashboard metrics HTTP boundary', () => {
  it('requires the dedicated cookie, origin, purpose and metrics permission', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AdminDashboardMetricsController)).toBe(
      'admin/dashboard/metrics',
    );
    expect(
      Reflect.getMetadata('authentication:route', AdminDashboardMetricsController),
    ).toMatchObject({ public: false, providers: [AdminSessionCookieProvider] });
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminDashboardMetricsController)).toEqual(
      expect.arrayContaining([AdminOriginGuard, AdminSessionPurposeGuard]),
    );
    const handler = Object.getOwnPropertyDescriptor(
      AdminDashboardMetricsController.prototype,
      'read',
    )?.value;
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([AuthorizationGuard]);
  });

  it('denies missing, unallowlisted and ordinary principals', () => {
    const guard = new AdminDashboardMetricsGuard(
      new ConfigService({ SUPERADMIN_USER_IDS: actor.id }),
    );
    expect(guard.canActivate(context(actor))).toBe(true);
    for (const user of [
      undefined,
      { ...actor, id: 'other' },
      { ...actor, role: 'ATHLETE' },
      { ...actor, role: 'TRAINER' },
    ]) {
      expect(() => guard.canActivate(context(user))).toThrow(ForbiddenException);
    }
    expect(() =>
      new AdminDashboardMetricsGuard(new ConfigService()).canActivate(context(actor)),
    ).toThrow(ForbiddenException);
  });

  it('returns only the validated result and audits successful reads', async () => {
    const metrics = { read: vi.fn().mockResolvedValue(result) };
    const audit = { record: vi.fn() };
    const controller = new AdminDashboardMetricsController(metrics as never, audit as never);
    const req = {} as never;
    await expect(controller.read(actor, req)).resolves.toEqual(result);
    expect(metrics.read).toHaveBeenCalledExactlyOnceWith(actor);
    expect(audit.record).toHaveBeenCalledExactlyOnceWith(
      { permission: 'admin.metrics.read', actorId: actor.id, outcome: 'allowed' },
      req,
    );
  });

  it('does not audit failed or malformed reads as allowed', async () => {
    const metrics = {
      read: vi
        .fn()
        .mockResolvedValueOnce({ ...result, email: 'unexpected' })
        .mockRejectedValueOnce(new Error('unavailable')),
    };
    const audit = { record: vi.fn() };
    const controller = new AdminDashboardMetricsController(metrics as never, audit as never);
    await expect(controller.read(actor, {} as never)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(controller.read(actor, {} as never)).rejects.toThrow('unavailable');
    expect(audit.record).not.toHaveBeenCalled();
  });
});
