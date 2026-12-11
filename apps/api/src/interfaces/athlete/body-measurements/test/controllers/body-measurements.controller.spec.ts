import { BodyMeasurementOwnerAuthorizationPolicy } from '../../policies/body-measurement-owner-authorization.policy.js';
import { BodyMeasurementsController } from '../../controllers/body-measurements.controller.js';
import type {
  BodyMeasurementsService,
  BodyMeasurementStatisticsService,
} from '#core/body-measurements/public-api';

describe('BodyMeasurementsController', () => {
  const service = {
    create: vi.fn(),
    findMany: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  };
  const statisticsService = {
    getStatistics: vi.fn(),
  };
  const actor = { id: 'f09d7567-626e-45d8-99f1-829ce4204fbd' };
  const authorization = { authorize: vi.fn() };
  let controller: BodyMeasurementsController;

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new BodyMeasurementsController(
      service as unknown as BodyMeasurementsService,
      statisticsService as unknown as BodyMeasurementStatisticsService,
      authorization as never,
    );
  });

  it('passes the authenticated user ID and new measurement unchanged', async () => {
    const input = { weightKg: 81.25, notes: 'Morning measurement' };
    const result = { id: 'measurement-1', ...input };
    service.create.mockResolvedValue(result);

    await expect(controller.create(actor.id, input)).resolves.toBe(result);
    expect(service.create).toHaveBeenCalledWith(actor.id, input);
    expect(service.create).toHaveBeenCalledTimes(1);
  });

  it('uses authenticated user ID for paginated history', async () => {
    const query = { page: 2, limit: 10 };
    const result = { data: [], meta: { total: 0 } };
    service.findMany.mockResolvedValue(result);

    await expect(controller.findMany(actor.id, query)).resolves.toBe(result);
    expect(service.findMany).toHaveBeenCalledWith(actor.id, query);
  });

  it('delegates the statistics query to the statistics service, scoped by actor ID', async () => {
    const query = { metric: 'weightKg' as const, range: '90d' as const };
    const result = { metric: 'weightKg', series: [] };
    statisticsService.getStatistics.mockResolvedValue(result);

    await expect(controller.statistics(actor.id, query)).resolves.toBe(result);
    expect(statisticsService.getStatistics).toHaveBeenCalledWith(actor.id, query);
    expect(service.findOne).not.toHaveBeenCalled();
  });

  it('looks up a single measurement for the authenticated user', async () => {
    const result = { id: 'measurement-1', weightKg: 81.25 };
    service.findOne.mockResolvedValue(result);

    await expect(controller.findOne(actor.id, 'measurement-1')).resolves.toBe(result);
    expect(service.findOne).toHaveBeenCalledWith(actor.id, 'measurement-1');
  });

  it('passes partial updates with the measurement ID and authenticated user ID', async () => {
    const input = { weightKg: 81.5 };
    const result = { id: 'measurement-1', ...input };
    service.update.mockResolvedValue(result);

    await expect(controller.update(actor.id, 'measurement-1', input)).resolves.toBe(result);
    expect(service.update).toHaveBeenCalledWith(actor.id, 'measurement-1', input);
  });

  it('delegates record deletion with the authenticated user ID', async () => {
    service.remove.mockResolvedValue(undefined);

    await expect(controller.remove(actor.id, 'measurement-1')).resolves.toBeUndefined();
    expect(service.remove).toHaveBeenCalledWith(actor.id, 'measurement-1');
  });

  it('propagates service errors instead of falling back to another actor', async () => {
    const error = new Error('Measurement not found');
    service.findOne.mockRejectedValue(error);

    await expect(controller.findOne(actor.id, 'missing-id')).rejects.toBe(error);
    expect(service.findOne).toHaveBeenCalledWith(actor.id, 'missing-id');
  });

  function calls(ownerId: string | undefined) {
    return [
      () => controller.create(ownerId, { weightKg: 81 }),
      () => controller.findMany(ownerId, { page: 1, limit: 10 }),
      () => controller.statistics(ownerId, { metric: 'weightKg', range: '7d' }),
      () => controller.findOne(ownerId, 'measurement-1'),
      () => controller.update(ownerId, 'measurement-1', { weightKg: 82 }),
      () => controller.remove(ownerId, 'measurement-1'),
    ];
  }

  it('authorizes the minimal owner identity before each of the six service calls', async () => {
    const methods = [
      service.create,
      service.findMany,
      statisticsService.getStatistics,
      service.findOne,
      service.update,
      service.remove,
    ];
    for (const [index, call] of calls(actor.id).entries()) {
      await call();
      expect(authorization.authorize).toHaveBeenNthCalledWith(
        index + 1,
        BodyMeasurementOwnerAuthorizationPolicy,
        'requireAccessOwnMeasurements',
        { id: actor.id },
      );
      expect(authorization.authorize.mock.invocationCallOrder[index]).toBeLessThan(
        methods[index]!.mock.invocationCallOrder[0]!,
      );
    }
  });

  it('denies a missing or malformed authenticated owner before policy or service calls', async () => {
    for (const id of [undefined, '', 'not-a-uuid']) {
      for (const call of calls(id))
        await expect(call()).rejects.toThrow('Insufficient permissions');
    }
    expect(authorization.authorize).not.toHaveBeenCalled();
    for (const method of [...Object.values(service), ...Object.values(statisticsService)])
      expect(method).not.toHaveBeenCalled();
  });

  it('denies every operation before service access when authorization rejects', async () => {
    authorization.authorize.mockRejectedValue(new Error('denied'));
    for (const call of calls(actor.id)) await expect(call()).rejects.toThrow('denied');
    expect(authorization.authorize).toHaveBeenCalledTimes(6);
    for (const method of [...Object.values(service), ...Object.values(statisticsService)])
      expect(method).not.toHaveBeenCalled();
  });
});
