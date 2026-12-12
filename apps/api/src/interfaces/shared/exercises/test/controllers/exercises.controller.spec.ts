import { AuthorizationService } from '@nestjs/authorization';
import { Test, TestingModule } from '@nestjs/testing';

import { ExercisesController } from '../../controllers/exercises.controller.js';
import {
  ExercisesService,
  type ExerciseActor,
  type CreateExerciseDto,
  type UpdateExerciseDto,
} from '#core/exercises/public-api';

describe('ExercisesController', () => {
  let controller: ExercisesController;

  const exercisesService = {
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
  };

  const athlete: ExerciseActor = {
    id: 'f09d7567-626e-45d8-99f1-829ce4204fbd',
    role: 'ATHLETE',
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ExercisesController],
      providers: [
        {
          provide: AuthorizationService,
          useValue: { authorize: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: ExercisesService,
          useValue: exercisesService,
        },
      ],
    }).compile();

    controller = module.get<ExercisesController>(ExercisesController);
  });

  describe('create', () => {
    it('should pass authenticated user and body to service', async () => {
      const body: CreateExerciseDto = {
        name: 'Custom Bench Press',
        exerciseType: 'STRENGTH',
        muscleGroups: [
          {
            slug: 'chest',
            role: 'PRIMARY',
          },
        ],
        equipment: ['barbell', 'bench'],
      };

      const exercise = {
        id: 'exercise-1',
        name: body.name,
      };

      exercisesService.create.mockResolvedValue(exercise);

      const result = await controller.create(athlete, body);

      expect(exercisesService.create).toHaveBeenCalledWith(athlete, body);

      expect(result).toEqual(exercise);
    });

    it('should propagate service errors', async () => {
      const error = new Error('Exercise creation failed');

      exercisesService.create.mockRejectedValue(error);

      await expect(
        controller.create(athlete, {
          name: 'Custom Exercise',
          exerciseType: 'STRENGTH',
          muscleGroups: [{ slug: 'chest', role: 'PRIMARY' }],
          equipment: [],
        }),
      ).rejects.toBe(error);
    });
  });

  describe('update', () => {
    it('should pass exercise ID, user and body to service', async () => {
      const body: UpdateExerciseDto = {
        name: 'Updated Bench Press',
      };

      const exercise = {
        id: 'exercise-1',
        name: body.name,
      };

      exercisesService.update.mockResolvedValue(exercise);

      const result = await controller.update('exercise-1', athlete, body);

      expect(exercisesService.update).toHaveBeenCalledWith('exercise-1', athlete, body);

      expect(result).toEqual(exercise);
    });
  });

  describe('archive', () => {
    it('should archive an exercise', async () => {
      const response = {
        id: 'exercise-1',
        isArchived: true,
      };

      exercisesService.archive.mockResolvedValue(response);

      const result = await controller.archive('exercise-1', athlete);

      expect(exercisesService.archive).toHaveBeenCalledWith('exercise-1', athlete);

      expect(result).toEqual(response);
    });
  });
});
