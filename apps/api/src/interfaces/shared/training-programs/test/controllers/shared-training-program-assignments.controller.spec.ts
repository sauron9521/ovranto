import {
  TrainingProgramsService,
  type TrainingProgramActor,
} from '#core/training-programs/public-api';
import { SharedTrainingProgramAssignmentsController } from '../../controllers/shared-training-program-assignments.controller.js';

describe('SharedTrainingProgramAssignmentsController', () => {
  const service = {
    findManyAssignments: vi.fn(),
    findOneAssignmentDetails: vi.fn(),
  };

  const authorization = { authorize: vi.fn() };
  let controller: SharedTrainingProgramAssignmentsController;

  const actor: TrainingProgramActor = {
    id: 'trainer-1',
    role: 'TRAINER',
  };

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
    controller = new SharedTrainingProgramAssignmentsController(
      service as unknown as TrainingProgramsService,
      authorization as never,
    );
  });

  it('should return assignments for current user', async () => {
    const query = {
      page: 1,
      limit: 20,
      status: 'ACTIVE' as const,
    };

    service.findManyAssignments.mockResolvedValue({
      data: [],
      meta: {},
    });

    await controller.findManyAssignments({ ...actor, role: 'TRAINER', realm: 'ordinary' }, query);

    expect(service.findManyAssignments).toHaveBeenCalledWith(actor, query);
  });

  it('passes a summary view to the assignment service', async () => {
    const query = { page: 1, limit: 20, view: 'summary' as const };
    service.findManyAssignments.mockResolvedValue({ data: [], meta: {} });
    await controller.findManyAssignments({ ...actor, role: 'TRAINER', realm: 'ordinary' }, query);
    expect(service.findManyAssignments).toHaveBeenCalledWith(actor, query);
  });

  it('forwards a trainer relationship filter only as validated query data', async () => {
    const query = {
      page: 1,
      limit: 8,
      view: 'summary' as const,
      trainerAthleteId: '123e4567-e89b-42d3-a456-426614174000',
    };
    service.findManyAssignments.mockResolvedValue({ data: [], meta: { total: 0 } });
    await controller.findManyAssignments({ ...actor, role: 'TRAINER', realm: 'ordinary' }, query);
    expect(service.findManyAssignments).toHaveBeenCalledExactlyOnceWith(actor, query);
  });

  it('should return one assignment with full program details', async () => {
    const details = {
      id: 'assignment-1',
      version: {
        id: 'version-1',
        workouts: [],
      },
    };

    service.findOneAssignmentDetails.mockResolvedValue(details);

    const result = await controller.findOneAssignment('assignment-1', {
      ...actor,
      role: 'TRAINER',
      realm: 'ordinary',
    });

    expect(service.findOneAssignmentDetails).toHaveBeenCalledWith('assignment-1', actor);

    expect(result).toEqual(details);
  });
});
