import { WorkoutAnalyticsAuthorizationPolicy } from '../../policies/workout-analytics-authorization.policy.js';
import { WorkoutAnalyticsController } from '../../controllers/workout-analytics.controller.js';
import type {
  WorkoutAnalyticsService,
  WorkoutAnalyticsQuery,
  WorkoutActor,
} from '#core/workout-analytics/public-api';

describe('WorkoutAnalyticsController', () => {
  const service = {
    summary: vi.fn(),
    personalRecords: vi.fn(),
    exercise: vi.fn(),
    previousSets: vi.fn(),
  };
  const athlete: WorkoutActor = { id: 'athlete-1', role: 'ATHLETE' };
  const principal = { id: athlete.id, role: 'ATHLETE', realm: 'ordinary' } as const;
  const authorization = { authorize: vi.fn() };
  let controller: WorkoutAnalyticsController;

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new WorkoutAnalyticsController(
      service as unknown as WorkoutAnalyticsService,
      authorization as never,
    );
  });

  it('delegates summary with the current athlete and selected range', async () => {
    const query: WorkoutAnalyticsQuery = { range: '7d' };
    const response = { range: '7d', workoutCount: 3, daily: [] };
    service.summary.mockResolvedValue(response);

    await expect(controller.summary(principal, query)).resolves.toBe(response);
    expect(service.summary).toHaveBeenCalledTimes(1);
    expect(service.summary).toHaveBeenCalledWith(athlete, query);
    expect(authorization.authorize).toHaveBeenCalledExactlyOnceWith(
      WorkoutAnalyticsAuthorizationPolicy,
      'requireReadPersonalAnalytics',
      principal,
    );
    expect(authorization.authorize.mock.invocationCallOrder[0]).toBeLessThan(
      service.summary.mock.invocationCallOrder[0]!,
    );
    expect(service.exercise).not.toHaveBeenCalled();
  });

  it('delegates lifetime personal records with the authenticated actor only', async () => {
    const response = { exerciseCount: 2, asOf: new Date() };
    service.personalRecords.mockResolvedValue(response);
    await expect(controller.personalRecords(principal)).resolves.toBe(response);
    expect(service.personalRecords).toHaveBeenCalledExactlyOnceWith(athlete);
  });

  it('delegates exercise history with the original actor, ID and range', async () => {
    const query: WorkoutAnalyticsQuery = { range: '90d' };
    const exerciseId = '11111111-1111-4111-8111-111111111111';
    const response = { exerciseId, workoutCount: 2, daily: [] };
    service.exercise.mockResolvedValue(response);

    await expect(controller.exercise(principal, exerciseId, query)).resolves.toBe(response);
    expect(service.exercise).toHaveBeenCalledTimes(1);
    expect(service.exercise).toHaveBeenCalledWith(athlete, exerciseId, query);
    expect(service.summary).not.toHaveBeenCalled();
  });

  it('delegates previous sets using the authenticated actor and exercise only', async () => {
    const exerciseId = '11111111-1111-4111-8111-111111111111';
    const response = { exerciseId, workoutCompletedAt: null, sets: [] };
    service.previousSets.mockResolvedValue(response);
    await expect(controller.previousSets(principal, exerciseId, {})).resolves.toBe(response);
    expect(service.previousSets).toHaveBeenCalledExactlyOnceWith(athlete, exerciseId);
  });

  it('preserves errors from the service without exposing extra data', async () => {
    const error = new Error('Access denied');
    const query: WorkoutAnalyticsQuery = { range: '30d' };
    service.summary.mockRejectedValue(error);

    await expect(controller.summary(principal, query)).rejects.toBe(error);
    expect(service.summary).toHaveBeenCalledTimes(1);
    expect(service.summary).toHaveBeenCalledWith(athlete, query);
  });

  it('rejects invalid realm or policy denial before any analytics service call', async () => {
    const admin = { realm: 'admin', id: athlete.id, role: 'ADMIN', assurance: 'totp' } as const;
    const query = { range: '30d' } as const;
    const exerciseId = '11111111-1111-4111-8111-111111111111';
    const check = async (
      candidate: Parameters<WorkoutAnalyticsController['summary']>[0],
      message: string,
    ) => {
      await expect(controller.summary(candidate, query)).rejects.toThrow(message);
      await expect(controller.personalRecords(candidate)).rejects.toThrow(message);
      await expect(controller.exercise(candidate, exerciseId, query)).rejects.toThrow(message);
      await expect(controller.previousSets(candidate, exerciseId, {})).rejects.toThrow(message);
    };
    await check(null, 'Only athletes can manage personal workouts');
    await check(admin, 'Only athletes can manage personal workouts');
    authorization.authorize.mockRejectedValue(new Error('denied'));
    await check(principal, 'denied');
    expect(authorization.authorize).toHaveBeenCalledTimes(4);
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
  });

  it('forwards an ordinary TRAINER unchanged to the current capability check', async () => {
    const trainer = { ...principal, role: 'TRAINER' } as const;
    await controller.personalRecords(trainer);
    expect(service.personalRecords).toHaveBeenCalledExactlyOnceWith({
      id: trainer.id,
      role: 'TRAINER',
    });
  });
});
