import { WorkoutEditAuthorizationPolicy } from '../../policies/workout-edit-authorization.policy.js';
import { WorkoutCreationAuthorizationPolicy } from '../../policies/workout-creation-authorization.policy.js';
import { WorkoutLifecycleAuthorizationPolicy } from '../../policies/workout-lifecycle-authorization.policy.js';
import { WorkoutReadAuthorizationPolicy } from '../../policies/workout-read-authorization.policy.js';
import { WorkoutsController } from '../../controllers/workouts.controller.js';
import { WorkoutsService, type WorkoutActor } from '#core/workouts/public-api';

describe('WorkoutsController', () => {
  const service = {
    create: vi.fn(),
    findMany: vi.fn(),
    findOne: vi.fn(),
    exportCompleted: vi.fn(),
    update: vi.fn(),
    start: vi.fn(),
    updateSet: vi.fn(),
    complete: vi.fn(),
    cancel: vi.fn(),
    createFromProgram: vi.fn(),
    createFromTemplate: vi.fn(),
    createFromSharedTemplate: vi.fn(),
  };

  const athlete: WorkoutActor = { id: 'athlete-1', role: 'ATHLETE' };
  const principal = { id: athlete.id, role: 'ATHLETE', realm: 'ordinary' } as const;
  const authorization = { authorize: vi.fn() };
  let controller: WorkoutsController;

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new WorkoutsController(
      service as unknown as WorkoutsService,
      authorization as never,
    );
  });

  it('passes the workout creation DTO, athlete and Idempotency-Key unchanged', async () => {
    const body = {
      title: 'Strength day',
      exercises: [
        {
          exerciseId: 'exercise-1',
          sets: [{ plannedReps: 8 }],
        },
      ],
    };
    const result = { id: 'workout-1' };
    service.create.mockResolvedValue(result);

    await expect(controller.create(principal, body, 'creation-key-1')).resolves.toBe(result);
    expect(service.create).toHaveBeenCalledWith(athlete, body, 'creation-key-1');
  });

  it('preserves optional absence of Idempotency-Key on creation', async () => {
    service.create.mockResolvedValue({ id: 'workout-1' });
    const body = {
      title: 'Strength day',
      exercises: [
        {
          exerciseId: 'exercise-1',
          sets: [{ plannedReps: 8 }],
        },
      ],
    };

    await controller.create(principal, body);
    expect(service.create).toHaveBeenCalledWith(athlete, body, undefined);
  });

  it('delegates paginated list with the same query and actor', async () => {
    const query = { page: 1, limit: 20, view: 'summary' as const };
    const result = { data: [], meta: {} };
    service.findMany.mockResolvedValue(result);

    await expect(controller.findMany(principal, query)).resolves.toBe(result);
    expect(service.findMany).toHaveBeenCalledWith(athlete, query);
    expect(authorization.authorize).toHaveBeenCalledExactlyOnceWith(
      WorkoutReadAuthorizationPolicy,
      'requireReadPersonalWorkouts',
      principal,
    );
    expect(authorization.authorize.mock.invocationCallOrder[0]).toBeLessThan(
      service.findMany.mock.invocationCallOrder[0]!,
    );
  });

  it('delegates findOne with the same workout identifier', async () => {
    const result = { id: 'workout-1' };
    service.findOne.mockResolvedValue(result);

    await expect(controller.findOne('workout-1', principal)).resolves.toBe(result);
    expect(service.findOne).toHaveBeenCalledWith('workout-1', athlete);
  });

  it('delegates export with the workout ID, current owner and requested locale', async () => {
    const query = { locale: 'en' as const };
    const result = { schemaVersion: 1, workout: {}, text: 'Workout' };
    service.exportCompleted.mockResolvedValue(result);

    await expect(controller.exportCompleted('workout-1', principal, query)).resolves.toBe(result);
    expect(service.exportCompleted).toHaveBeenCalledWith('workout-1', athlete, query);
  });

  it('delegates workout update with the original body and athlete', async () => {
    const body = { title: 'Progression day' };
    const result = { id: 'workout-1' };
    service.update.mockResolvedValue(result);

    await expect(controller.update('workout-1', principal, body)).resolves.toBe(result);
    expect(service.update).toHaveBeenCalledWith('workout-1', athlete, body);
  });

  it('delegates starting a workout to the service', async () => {
    const result = { id: 'workout-1', status: 'IN_PROGRESS' };
    service.start.mockResolvedValue(result);

    await expect(controller.start('workout-1', principal)).resolves.toBe(result);
    expect(service.start).toHaveBeenCalledWith('workout-1', athlete);
  });

  it('delegates set updates with both resource ids and status DTO', async () => {
    const body = { status: 'COMPLETED' as const, actualReps: 8 };
    const result = { id: 'set-1', status: 'COMPLETED' };
    service.updateSet.mockResolvedValue(result);

    await expect(controller.updateSet('workout-1', 'set-1', principal, body)).resolves.toBe(result);
    expect(service.updateSet).toHaveBeenCalledWith('workout-1', 'set-1', athlete, body);
  });

  it('delegates workout completion to the service', async () => {
    const result = { id: 'workout-1', status: 'COMPLETED' };
    service.complete.mockResolvedValue(result);

    await expect(controller.complete('workout-1', principal)).resolves.toBe(result);
    expect(service.complete).toHaveBeenCalledWith('workout-1', athlete);
  });

  it('delegates cancellation without changing the actor', async () => {
    const result = { id: 'workout-1', status: 'CANCELLED' };
    service.cancel.mockResolvedValue(result);

    await expect(controller.cancel('workout-1', principal)).resolves.toBe(result);
    expect(service.cancel).toHaveBeenCalledWith('workout-1', athlete);
  });

  it('preserves assignment DTO and Idempotency-Key on program-derived creation', async () => {
    const body = {
      assignmentId: '11111111-1111-4111-8111-111111111111',
      programWorkoutId: '22222222-2222-4222-8222-222222222222',
    };
    const result = { id: 'workout-from-program-1' };
    service.createFromProgram.mockResolvedValue(result);

    await expect(controller.createFromProgram(principal, body, 'program-key-1')).resolves.toBe(
      result,
    );
    expect(service.createFromProgram).toHaveBeenCalledWith(athlete, body, 'program-key-1');
  });
  it('forwards the exact reviewed template revision and key', async () => {
    const body = {
      templateId: '11111111-1111-4111-8111-111111111111',
      expectedRevision: 'a'.repeat(64),
    };
    const result = { id: 'workout' };
    service.createFromTemplate.mockResolvedValue(result);
    await expect(controller.createFromTemplate(principal, body, 'template-key-1')).resolves.toBe(
      result,
    );
    expect(service.createFromTemplate).toHaveBeenCalledExactlyOnceWith(
      athlete,
      body,
      'template-key-1',
    );
  });
  it('forwards shared template intent and retry key', async () => {
    const body = { shareId: 'share', expectedRevision: 'a'.repeat(64) };
    const result = { id: 'workout' };
    service.createFromSharedTemplate.mockResolvedValue(result);
    await expect(controller.createFromSharedTemplate(principal, body, 'shared-key')).resolves.toBe(
      result,
    );
    expect(service.createFromSharedTemplate).toHaveBeenCalledExactlyOnceWith(
      athlete,
      body,
      'shared-key',
    );
  });

  it('denies every read before service execution and leaves mutations independent', async () => {
    const admin = { realm: 'admin', id: athlete.id, role: 'ADMIN', assurance: 'totp' } as const;
    for (const rejected of [null, admin]) {
      await expect(controller.findMany(rejected, { page: 1, limit: 20 })).rejects.toThrow(
        'Only athletes can manage personal workouts',
      );
      await expect(controller.findOne('workout-1', rejected)).rejects.toThrow(
        'Only athletes can manage personal workouts',
      );
      await expect(
        controller.exportCompleted('workout-1', rejected, { locale: 'en' }),
      ).rejects.toThrow('Only athletes can manage personal workouts');
    }
    authorization.authorize.mockRejectedValue(new Error('denied'));
    await expect(controller.findMany(principal, { page: 1, limit: 20 })).rejects.toThrow('denied');
    await expect(controller.findOne('workout-1', principal)).rejects.toThrow('denied');
    await expect(
      controller.exportCompleted('workout-1', principal, { locale: 'en' }),
    ).rejects.toThrow('denied');
    expect(service.findMany).not.toHaveBeenCalled();
    expect(service.findOne).not.toHaveBeenCalled();
    expect(service.exportCompleted).not.toHaveBeenCalled();
    expect(authorization.authorize).toHaveBeenCalledTimes(3);
    authorization.authorize.mockResolvedValue(undefined);
    await controller.update('workout-1', principal, { title: 'Independent edit ability' });
    expect(authorization.authorize).toHaveBeenLastCalledWith(
      WorkoutEditAuthorizationPolicy,
      'requireEditPersonalWorkout',
      principal,
    );
    expect(service.update).toHaveBeenCalledExactlyOnceWith('workout-1', athlete, {
      title: 'Independent edit ability',
    });
  });

  it('retains ordinary TRAINER access to personal workouts without deriving a capability grant', async () => {
    const trainer = { ...principal, role: 'TRAINER' } as const;
    await controller.findOne('workout-1', trainer);
    expect(service.findOne).toHaveBeenCalledExactlyOnceWith('workout-1', {
      id: trainer.id,
      role: 'TRAINER',
    });
  });

  it.each(['start', 'complete', 'cancel'] as const)(
    'authorizes %s before delegating the original identity and ID',
    async (method) => {
      const trainer = { ...principal, role: 'TRAINER' } as const;
      const result = { id: 'workout-1' };
      service[method].mockResolvedValue(result);
      await expect(controller[method]('workout-1', trainer)).resolves.toBe(result);
      expect(authorization.authorize).toHaveBeenCalledExactlyOnceWith(
        WorkoutLifecycleAuthorizationPolicy,
        'requireTransitionPersonalWorkout',
        trainer,
      );
      expect(service[method]).toHaveBeenCalledExactlyOnceWith('workout-1', {
        id: trainer.id,
        role: 'TRAINER',
      });
      expect(authorization.authorize.mock.invocationCallOrder[0]).toBeLessThan(
        service[method].mock.invocationCallOrder[0]!,
      );
    },
  );

  it.each(['start', 'complete', 'cancel'] as const)(
    'denies %s before any service call',
    async (method) => {
      const admin = { realm: 'admin', id: athlete.id, role: 'ADMIN', assurance: 'totp' } as const;
      for (const rejected of [null, admin]) {
        await expect(controller[method]('workout-1', rejected)).rejects.toThrow(
          'Only athletes can manage personal workouts',
        );
      }
      expect(authorization.authorize).not.toHaveBeenCalled();
      authorization.authorize.mockRejectedValue(new Error('denied'));
      await expect(controller[method]('workout-1', principal)).rejects.toThrow('denied');
      expect(service[method]).not.toHaveBeenCalled();
    },
  );

  const creationCases = [
    [
      'create',
      {
        title: 'Personal workout',
        exercises: [{ exerciseId: 'exercise-1', sets: [{ plannedReps: 8 }] }],
      },
    ],
    ['createFromProgram', { assignmentId: 'assignment', programWorkoutId: 'program-workout' }],
    ['createFromTemplate', { templateId: 'template', expectedRevision: 'a'.repeat(64) }],
    ['createFromSharedTemplate', { shareId: 'share', expectedRevision: 'b'.repeat(64) }],
  ] as const;

  it.each(creationCases)(
    'authorizes %s before delegating the original DTO and key',
    async (method, body) => {
      const trainer = { ...principal, role: 'TRAINER' } as const;
      const result = { id: 'workout-1' };
      service[method].mockResolvedValue(result);
      await expect(controller[method](trainer, body as never, 'same-request-key')).resolves.toBe(
        result,
      );
      expect(authorization.authorize).toHaveBeenCalledExactlyOnceWith(
        WorkoutCreationAuthorizationPolicy,
        'requireCreatePersonalWorkout',
        trainer,
      );
      expect(service[method]).toHaveBeenCalledExactlyOnceWith(
        { id: trainer.id, role: 'TRAINER' },
        body,
        'same-request-key',
      );
      expect(authorization.authorize.mock.invocationCallOrder[0]).toBeLessThan(
        service[method].mock.invocationCallOrder[0]!,
      );
    },
  );

  it.each(creationCases)('denies %s before any service or replay lookup', async (method, body) => {
    const admin = { realm: 'admin', id: athlete.id, role: 'ADMIN', assurance: 'totp' } as const;
    for (const rejected of [null, admin]) {
      await expect(controller[method](rejected, body as never, 'same-request-key')).rejects.toThrow(
        'Only athletes can manage personal workouts',
      );
    }
    expect(authorization.authorize).not.toHaveBeenCalled();
    authorization.authorize.mockRejectedValue(new Error('denied'));
    await expect(controller[method](principal, body as never, 'same-request-key')).rejects.toThrow(
      'denied',
    );
    expect(service[method]).not.toHaveBeenCalled();
  });

  it('authorizes edits and revision-bearing set updates before service execution', async () => {
    const trainer = { ...principal, role: 'TRAINER' } as const;
    const actor = { id: trainer.id, role: 'TRAINER' };
    const body = { status: 'COMPLETED' as const, actualReps: 8, expectedRevision: 3 };
    await controller.update('workout-1', trainer, { title: 'Planned edit' });
    await controller.updateSet('workout-1', 'set-1', trainer, body);
    expect(authorization.authorize).toHaveBeenCalledTimes(2);
    expect(authorization.authorize).toHaveBeenNthCalledWith(
      1,
      WorkoutEditAuthorizationPolicy,
      'requireEditPersonalWorkout',
      trainer,
    );
    expect(authorization.authorize).toHaveBeenNthCalledWith(
      2,
      WorkoutEditAuthorizationPolicy,
      'requireEditPersonalWorkout',
      trainer,
    );
    expect(service.update).toHaveBeenCalledExactlyOnceWith('workout-1', actor, {
      title: 'Planned edit',
    });
    expect(service.updateSet).toHaveBeenCalledExactlyOnceWith('workout-1', 'set-1', actor, body);
    expect(authorization.authorize.mock.invocationCallOrder[0]).toBeLessThan(
      service.update.mock.invocationCallOrder[0]!,
    );
    expect(authorization.authorize.mock.invocationCallOrder[1]).toBeLessThan(
      service.updateSet.mock.invocationCallOrder[0]!,
    );
  });

  it('rejects both edits before service access for invalid realm or policy denial', async () => {
    const admin = { realm: 'admin', id: athlete.id, role: 'ADMIN', assurance: 'totp' } as const;
    const check = async (
      candidate: Parameters<WorkoutsController['update']>[1],
      message: string,
    ) => {
      await expect(
        controller.update('workout-1', candidate, { title: 'Denied edit' }),
      ).rejects.toThrow(message);
      await expect(
        controller.updateSet('workout-1', 'set-1', candidate, {
          status: 'COMPLETED',
          actualReps: 8,
          expectedRevision: 0,
        }),
      ).rejects.toThrow(message);
    };
    await check(null, 'Only athletes can manage personal workouts');
    await check(admin, 'Only athletes can manage personal workouts');
    expect(authorization.authorize).not.toHaveBeenCalled();
    authorization.authorize.mockRejectedValue(new Error('denied'));
    await check(principal, 'denied');
    expect(service.update).not.toHaveBeenCalled();
    expect(service.updateSet).not.toHaveBeenCalled();
  });
});
