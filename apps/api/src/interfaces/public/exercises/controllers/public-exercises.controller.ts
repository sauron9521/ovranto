import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import { Controller, Get, Param, Query, Version, VERSION_NEUTRAL } from '@nestjs/common';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiTags, ApiOkResponse } from '@nestjs/swagger';
import {
  exerciseListResponseSchema,
  exerciseResponseSchema,
  exerciseTaxonomyListResponseSchema,
} from '#infra/openapi/response-contracts';
import {
  ExercisesService,
  type ExerciseAccessContext,
  type ExerciseActor,
  type QueryExercisesDto,
  queryExercisesSchema,
  exerciseIdSchema,
} from '#core/exercises/public-api';
import { TrainerAthletesService } from '#core/trainer-athlete-relationships/public-api';

const EMPTY_ACCESS_CONTEXT: ExerciseAccessContext = {
  activeTrainerIds: [],
  activeAthleteIds: [],
};

@ApiTags('Exercises')
@Controller('exercises')
export class PublicExercisesController {
  constructor(
    private readonly exercisesService: ExercisesService,
    private readonly trainerAthletesService: TrainerAthletesService,
  ) {}

  @StableHttpOperation('ExercisesController', 'findMany', 'Exercises', RATE_LIMIT_POLICIES.read)
  @Version([VERSION_NEUTRAL, '1'])
  @Get()
  @ApiOkResponse({ schema: exerciseListResponseSchema })
  @Authenticate({ optional: true })
  @Can.Anyone()
  async findMany(
    @CurrentUser() user: ExerciseActor | null,
    @Query({ schema: queryExercisesSchema })
    query: QueryExercisesDto,
  ) {
    const access = user
      ? await this.trainerAthletesService.getExerciseAccessContext(user)
      : EMPTY_ACCESS_CONTEXT;

    return this.exercisesService.findMany(user, query, access);
  }

  /** Specific routes must precede /:id, which accepts only UUIDs. */
  @StableHttpOperation(
    'ExercisesController',
    'listMuscleGroups',
    'Exercises',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get('muscle-groups')
  @ApiOkResponse({ schema: exerciseTaxonomyListResponseSchema })
  @Authenticate({ optional: true })
  @Can.Anyone()
  listMuscleGroups() {
    return this.exercisesService.listMuscleGroups();
  }

  @StableHttpOperation(
    'ExercisesController',
    'listEquipment',
    'Exercises',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get('equipment')
  @ApiOkResponse({ schema: exerciseTaxonomyListResponseSchema })
  @Authenticate({ optional: true })
  @Can.Anyone()
  listEquipment() {
    return this.exercisesService.listEquipment();
  }

  @StableHttpOperation('ExercisesController', 'findOne', 'Exercises', RATE_LIMIT_POLICIES.read)
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':id')
  @ApiOkResponse({ schema: exerciseResponseSchema })
  @Authenticate({ optional: true })
  @Can.Anyone()
  async findOne(
    @Param('id', { schema: exerciseIdSchema }) id: string,
    @CurrentUser() user: ExerciseActor | null,
  ) {
    const access = user
      ? await this.trainerAthletesService.getExerciseAccessContext(user)
      : EMPTY_ACCESS_CONTEXT;

    return this.exercisesService.findOne(id, user, access);
  }
}
