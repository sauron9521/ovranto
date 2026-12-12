import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { authorizeExerciseActor } from '../policies/exercise-actor-authorization.policy.js';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import {
  Body,
  Controller,
  Delete,
  Param,
  Patch,
  Post,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiTags,
  ApiOkResponse,
  ApiCreatedResponse,
} from '@nestjs/swagger';
import {
  archivedExerciseResponseSchema,
  exerciseResponseSchema,
} from '#infra/openapi/response-contracts';
import {
  ExercisesService,
  type ExerciseActor,
  type CreateExerciseDto,
  createExerciseSchema,
  type UpdateExerciseDto,
  updateExerciseSchema,
  exerciseIdSchema,
} from '#core/exercises/public-api';

@ApiTags('Exercises')
@Controller('exercises')
export class ExercisesController {
  constructor(
    private readonly exercisesService: ExercisesService,
    private readonly authorization: AuthorizationService,
  ) {}

  @StableHttpOperation('ExercisesController', 'create', 'Exercises')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-actor')
  @Post()
  @ApiCreatedResponse({ schema: exerciseResponseSchema })
  @ApiCookieAuth('sessionCookie')
  @ApiBearerAuth('accessToken')
  async create(
    @CurrentUser() authenticatedActor: ExerciseActor,
    @Body({ schema: createExerciseSchema })
    body: CreateExerciseDto,
  ) {
    const user = await authorizeExerciseActor(this.authorization, authenticatedActor);
    return this.exercisesService.create(user, body);
  }

  @StableHttpOperation('ExercisesController', 'update', 'Exercises')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-actor')
  @Patch(':id')
  @ApiOkResponse({ schema: exerciseResponseSchema })
  @ApiCookieAuth('sessionCookie')
  @ApiBearerAuth('accessToken')
  async update(
    @Param('id', { schema: exerciseIdSchema }) id: string,
    @CurrentUser() authenticatedActor: ExerciseActor,
    @Body({ schema: updateExerciseSchema })
    body: UpdateExerciseDto,
  ) {
    const user = await authorizeExerciseActor(this.authorization, authenticatedActor);
    return this.exercisesService.update(id, user, body);
  }

  @StableHttpOperation('ExercisesController', 'archive', 'Exercises')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-actor')
  @Delete(':id')
  @ApiOkResponse({ schema: archivedExerciseResponseSchema })
  @ApiCookieAuth('sessionCookie')
  @ApiBearerAuth('accessToken')
  async archive(
    @Param('id', { schema: exerciseIdSchema }) id: string,
    @CurrentUser() authenticatedActor: ExerciseActor,
  ) {
    const user = await authorizeExerciseActor(this.authorization, authenticatedActor);
    return this.exercisesService.archive(id, user);
  }
}
