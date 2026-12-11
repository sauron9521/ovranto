import {
  TrainingProgramsService,
  type TrainingProgramActor,
} from '#core/training-programs/public-api';
import { AssignmentCompletionAuthorizationPolicy } from '../../policies/assignment-completion-authorization.policy.js';
import { AthleteTrainingProgramAssignmentsController } from '../../controllers/athlete-training-program-assignments.controller.js';

describe('AthleteTrainingProgramAssignmentsController', () => {
  const service = {
    completeAssignment: vi.fn(),
  };

  const authorization = { authorize: vi.fn() };
  let controller: AthleteTrainingProgramAssignmentsController;

  const actor: TrainingProgramActor = {
    id: 'athlete-1',
    role: 'ATHLETE',
  };

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new AthleteTrainingProgramAssignmentsController(
      service as unknown as TrainingProgramsService,
      authorization as never,
    );
  });

  it('should complete an assignment', async () => {
    service.completeAssignment.mockResolvedValue({
      id: 'assignment-1',
      status: 'COMPLETED',
    });

    await controller.completeAssignment('assignment-1', {
      id: actor.id,
      role: 'ATHLETE',
      realm: 'ordinary',
    });

    expect(service.completeAssignment).toHaveBeenCalledWith('assignment-1', actor);
  });

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'authorizes ordinary %s before preserving the assigned-side check',
    async (role) => {
      const principal = { id: actor.id, role, realm: 'ordinary' } as const;
      const result = { id: 'assignment-1', status: 'COMPLETED' };
      service.completeAssignment.mockResolvedValue(result);
      await expect(controller.completeAssignment('assignment-1', principal)).resolves.toBe(result);
      expect(authorization.authorize).toHaveBeenCalledExactlyOnceWith(
        AssignmentCompletionAuthorizationPolicy,
        'requireCompletePersonalAssignment',
        principal,
      );
      expect(service.completeAssignment).toHaveBeenCalledExactlyOnceWith('assignment-1', {
        id: actor.id,
        role,
      });
      expect(authorization.authorize.mock.invocationCallOrder[0]).toBeLessThan(
        service.completeAssignment.mock.invocationCallOrder[0]!,
      );
    },
  );

  it('rejects invalid realms and policy denial before resource lookup', async () => {
    const principal = { id: actor.id, role: 'ATHLETE', realm: 'ordinary' } as const;
    for (const candidate of [
      null,
      { realm: 'admin', id: actor.id, role: 'ADMIN', assurance: 'totp' } as const,
    ]) {
      await expect(controller.completeAssignment('assignment-1', candidate)).rejects.toThrow(
        'Only active participants can access program assignments',
      );
    }
    expect(authorization.authorize).not.toHaveBeenCalled();
    authorization.authorize.mockRejectedValue(new Error('denied'));
    await expect(controller.completeAssignment('assignment-1', principal)).rejects.toThrow(
      'denied',
    );
    expect(service.completeAssignment).not.toHaveBeenCalled();
  });
});
