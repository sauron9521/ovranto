import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { AuthorizationService } from '@nestjs/authorization';
import { TrainerDashboardAuthorizationPolicy } from '../../policies/trainer-dashboard-authorization.policy.js';

import { TrainerDashboardController } from '../../controllers/trainer-dashboard.controller.js';
import { TrainerDashboardService } from '#core/trainer-athlete-relationships/public-api';

describe('TrainerDashboardController', () => {
  const authorize = vi.fn();
  beforeEach(() => {
    vi.resetAllMocks();
    authorize.mockResolvedValue(undefined);
  });

  it('registers a read-only client-progress route with relationId', () => {
    const action = Object.getOwnPropertyDescriptor(
      TrainerDashboardController.prototype,
      'clientProgress',
    )?.value as (...args: unknown[]) => unknown;
    expect(Reflect.getMetadata(METHOD_METADATA, action)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, action)).toBe('clients/:relationId/progress');
  });

  it('registers one read-only overview route under the trainer-dashboard prefix', () => {
    expect(Reflect.getMetadata(PATH_METADATA, TrainerDashboardController)).toBe(
      'trainer-dashboard',
    );
    const action = Object.getOwnPropertyDescriptor(TrainerDashboardController.prototype, 'overview')
      ?.value as (...args: unknown[]) => unknown;
    expect(Reflect.getMetadata(METHOD_METADATA, action)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, action)).toBe('overview');
  });

  it('forwards only authenticated identity to the capability-checked service', async () => {
    const overview = vi.fn().mockResolvedValue({
      activeClients: 2,
      activeProgramAssignments: 1,
      completedProgramWorkouts30d: 3,
    });
    const module = await Test.createTestingModule({
      controllers: [TrainerDashboardController],
      providers: [
        { provide: TrainerDashboardService, useValue: { overview } },
        { provide: AuthorizationService, useValue: { authorize } },
      ],
    }).compile();
    const controller = module.get(TrainerDashboardController);
    const user = { id: 'u1', role: 'ATHLETE' as const };
    expect(await controller.overview({ ...user, realm: 'ordinary' })).toMatchObject({
      activeClients: 2,
    });
    expect(overview).toHaveBeenCalledOnce();
    expect(overview).toHaveBeenCalledWith(user);
    await module.close();
  });
  it('passes both authenticated identity and relationship ID to the service', async () => {
    const clientProgress = vi.fn().mockResolvedValue({ activeProgramAssignments: 1 });
    const module = await Test.createTestingModule({
      controllers: [TrainerDashboardController],
      providers: [
        { provide: TrainerDashboardService, useValue: { clientProgress } },
        { provide: AuthorizationService, useValue: { authorize } },
      ],
    }).compile();
    const user = { id: 'trainer1', role: 'ATHLETE' as const };
    expect(
      await module
        .get(TrainerDashboardController)
        .clientProgress({ ...user, realm: 'ordinary' }, 'r1'),
    ).toEqual({
      activeProgramAssignments: 1,
    });
    expect(clientProgress).toHaveBeenCalledWith(user, 'r1');
    await module.close();
  });

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'admits ordinary %s before both scoped reads',
    async (role) => {
      const dashboard = { overview: vi.fn(), clientProgress: vi.fn() };
      const controller = new TrainerDashboardController(dashboard as never, { authorize } as never);
      const principal = { id: 'trainer1', role, realm: 'ordinary' } as const;
      await controller.overview(principal);
      await controller.clientProgress(principal, 'r1');
      expect(authorize).toHaveBeenCalledTimes(2);
      expect(authorize).toHaveBeenNthCalledWith(
        1,
        TrainerDashboardAuthorizationPolicy,
        'requireReadDashboard',
        principal,
      );
      expect(authorize).toHaveBeenNthCalledWith(
        2,
        TrainerDashboardAuthorizationPolicy,
        'requireReadDashboard',
        principal,
      );
      expect(dashboard.overview).toHaveBeenCalledExactlyOnceWith({ id: principal.id, role });
      expect(dashboard.clientProgress).toHaveBeenCalledExactlyOnceWith(
        { id: principal.id, role },
        'r1',
      );
      expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(
        dashboard.overview.mock.invocationCallOrder[0]!,
      );
      expect(authorize.mock.invocationCallOrder[1]).toBeLessThan(
        dashboard.clientProgress.mock.invocationCallOrder[0]!,
      );
    },
  );

  it('denies invalid realm and policy denial before private reads', async () => {
    const dashboard = { overview: vi.fn(), clientProgress: vi.fn() };
    const controller = new TrainerDashboardController(dashboard as never, { authorize } as never);
    for (const principal of [
      null,
      { realm: 'admin', id: 'admin1', role: 'ADMIN', assurance: 'totp' } as const,
    ]) {
      await expect(controller.overview(principal)).rejects.toThrow(
        'Current trainer approval is required',
      );
      await expect(controller.clientProgress(principal, 'r1')).rejects.toThrow(
        'Current trainer approval is required',
      );
    }
    expect(authorize).not.toHaveBeenCalled();
    authorize.mockRejectedValue(new Error('denied'));
    const principal = { realm: 'ordinary', id: 'trainer1', role: 'TRAINER' } as const;
    await expect(controller.overview(principal)).rejects.toThrow('denied');
    await expect(controller.clientProgress(principal, 'r1')).rejects.toThrow('denied');
    expect(dashboard.overview).not.toHaveBeenCalled();
    expect(dashboard.clientProgress).not.toHaveBeenCalled();
  });
});
