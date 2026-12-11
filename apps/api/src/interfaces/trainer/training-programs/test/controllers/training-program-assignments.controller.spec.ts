import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { TrainerTrainingProgramAssignmentsController } from '../../controllers/training-program-assignments.controller.js';
import {
  TrainingProgramsService,
  type TrainingProgramActor,
} from '#core/training-programs/public-api';

describe('TrainingProgramAssignmentsController', () => {
  const service = {
    cancelAssignment: vi.fn(),
    assignVersionToAthlete: vi.fn(),
  };

  const authorization = { authorize: vi.fn() };
  let controller: TrainerTrainingProgramAssignmentsController;

  const actor: TrainingProgramActor = {
    id: 'trainer-1',
    role: 'TRAINER',
  };

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new TrainerTrainingProgramAssignmentsController(
      service as unknown as TrainingProgramsService,
      authorization as never,
    );
  });

  it('should cancel an assignment', async () => {
    const body = {
      reason: 'Program changed',
    };

    service.cancelAssignment.mockResolvedValue({
      id: 'assignment-1',
      status: 'CANCELLED',
    });

    await controller.cancelAssignment(
      'assignment-1',
      { ...actor, role: 'TRAINER', realm: 'ordinary' },
      body,
    );

    expect(service.cancelAssignment).toHaveBeenCalledWith('assignment-1', actor, body);
  });

  it('should assign a published version to an athlete', async () => {
    const body = {
      trainerAthleteId: 'relationship-1',
    };

    service.assignVersionToAthlete.mockResolvedValue({
      id: 'assignment-1',
      status: 'ACTIVE',
    });

    await controller.assignVersionToAthlete(
      'program-1',
      'version-1',
      { ...actor, role: 'TRAINER', realm: 'ordinary' },
      body,
    );

    expect(service.assignVersionToAthlete).toHaveBeenCalledWith(
      actor,
      'program-1',
      'version-1',
      body,
    );
  });
  it.each([
    ['cancelAssignment', 'assignments/:assignmentId/cancel', RequestMethod.POST],
    ['assignVersionToAthlete', ':programId/versions/:versionId/assignments', RequestMethod.POST],
  ] as const)('preserves the HTTP route for %s', (handler, path, method) => {
    const action = TrainerTrainingProgramAssignmentsController.prototype[handler];
    expect(Reflect.getMetadata(PATH_METADATA, action)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, action)).toBe(method);
  });
});
