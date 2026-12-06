import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';

import { Authenticate, CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiHeader,
  ApiTags,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiQuery,
} from '@nestjs/swagger';
import {
  workoutExportResponseSchema,
  workoutListResponseSchema,
  workoutSummaryListResponseSchema,
  workoutResponseSchema,
  workoutSetResponseSchema,
} from '#infra/openapi/response-contracts';

import {
  WorkoutsService,
  createWorkoutFromProgramSchema,
  createWorkoutFromTemplateSchema,
  createWorkoutFromSharedTemplateSchema,
  type CreateWorkoutFromSharedTemplateInput,
  type CreateWorkoutFromTemplateInput,
  createWorkoutSchema,
  queryWorkoutsSchema,
  updateWorkoutSchema,
  updateWorkoutSetSchema,
  workoutExportQuerySchema,
  workoutIdSchema,
  workoutSetIdSchema,
  type CreateWorkoutDto,
  type CreateWorkoutFromProgramInput,
  type QueryWorkoutsDto,
  type UpdateWorkoutDto,
  type UpdateWorkoutSetDto,
  type WorkoutActor,
  type WorkoutExportQuery,
} from '#core/workouts/public-api';

@ApiTags('Workouts')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('workouts')
@Authenticate()
export class WorkoutsController {
  constructor(private readonly workoutsService: WorkoutsService) {}

  @StableHttpOperation('WorkoutsController', 'create', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @Post()
  @ApiCreatedResponse({ schema: workoutResponseSchema })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Reuse the same key for retries of the same creation request.',
  })
  create(
    @CurrentUser() user: WorkoutActor,
    @Body({ schema: createWorkoutSchema })
    body: CreateWorkoutDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.workoutsService.create(user, body, idempotencyKey);
  }

  @StableHttpOperation('WorkoutsController', 'findMany', 'Workouts', RATE_LIMIT_POLICIES.read)
  @Version([VERSION_NEUTRAL, '1'])
  @Get()
  @ApiQuery({
    name: 'view',
    required: false,
    enum: ['full', 'summary'],
    description: 'Optional compact view; full remains the default for compatibility.',
  })
  @ApiQuery({
    name: 'sort',
    required: false,
    enum: ['scheduledAtAsc', 'completedAtDesc'],
    description:
      'Order by planned date ascending (requires status=PLANNED and scheduledFrom) or by completion date descending (requires status=COMPLETED).',
  })
  @ApiOkResponse({
    schema: { oneOf: [workoutListResponseSchema, workoutSummaryListResponseSchema] },
  })
  findMany(
    @CurrentUser() user: WorkoutActor,
    @Query({ schema: queryWorkoutsSchema })
    query: QueryWorkoutsDto,
  ) {
    return this.workoutsService.findMany(user, query);
  }

  @StableHttpOperation('WorkoutsController', 'findOne', 'Workouts', RATE_LIMIT_POLICIES.read)
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':id')
  @ApiOkResponse({ schema: workoutResponseSchema })
  findOne(@Param('id', { schema: workoutIdSchema }) id: string, @CurrentUser() user: WorkoutActor) {
    return this.workoutsService.findOne(id, user);
  }

  @StableHttpOperation(
    'WorkoutsController',
    'exportCompleted',
    'Workouts',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':id/export')
  @ApiOkResponse({ schema: workoutExportResponseSchema })
  exportCompleted(
    @Param('id', { schema: workoutIdSchema }) id: string,
    @CurrentUser() user: WorkoutActor,
    @Query({ schema: workoutExportQuerySchema }) query: WorkoutExportQuery,
  ) {
    return this.workoutsService.exportCompleted(id, user, query);
  }

  @StableHttpOperation('WorkoutsController', 'update', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':id')
  @ApiOkResponse({ schema: workoutResponseSchema })
  update(
    @Param('id', { schema: workoutIdSchema }) id: string,
    @CurrentUser() user: WorkoutActor,
    @Body({ schema: updateWorkoutSchema })
    body: UpdateWorkoutDto,
  ) {
    return this.workoutsService.update(id, user, body);
  }

  @StableHttpOperation('WorkoutsController', 'start', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':id/start')
  @ApiOkResponse({ schema: workoutResponseSchema })
  @HttpCode(HttpStatus.OK)
  start(@Param('id', { schema: workoutIdSchema }) id: string, @CurrentUser() user: WorkoutActor) {
    return this.workoutsService.start(id, user);
  }

  // Training sessions involve many legitimate writes; other mutations retain the strict default.
  @StableHttpOperation(
    'WorkoutsController',
    'updateSet',
    'Workouts',
    RATE_LIMIT_POLICIES.workoutSet,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':id/sets/:setId')
  @ApiOkResponse({ schema: workoutSetResponseSchema })
  updateSet(
    @Param('id', { schema: workoutIdSchema }) workoutId: string,
    @Param('setId', { schema: workoutSetIdSchema }) setId: string,
    @CurrentUser() user: WorkoutActor,
    @Body({ schema: updateWorkoutSetSchema })
    body: UpdateWorkoutSetDto,
  ) {
    return this.workoutsService.updateSet(workoutId, setId, user, body);
  }

  @StableHttpOperation('WorkoutsController', 'complete', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':id/complete')
  @ApiOkResponse({ schema: workoutResponseSchema })
  @HttpCode(HttpStatus.OK)
  complete(
    @Param('id', { schema: workoutIdSchema }) id: string,
    @CurrentUser() user: WorkoutActor,
  ) {
    return this.workoutsService.complete(id, user);
  }

  @StableHttpOperation('WorkoutsController', 'cancel', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':id/cancel')
  @ApiOkResponse({ schema: workoutResponseSchema })
  @HttpCode(HttpStatus.OK)
  cancel(@Param('id', { schema: workoutIdSchema }) id: string, @CurrentUser() user: WorkoutActor) {
    return this.workoutsService.cancel(id, user);
  }

  @StableHttpOperation('WorkoutsController', 'createFromProgram', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @Post('from-program')
  @ApiCreatedResponse({ schema: workoutResponseSchema })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Reuse the same key for retries of the same creation request.',
  })
  createFromProgram(
    @CurrentUser() actor: WorkoutActor,
    @Body({ schema: createWorkoutFromProgramSchema })
    body: CreateWorkoutFromProgramInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.workoutsService.createFromProgram(actor, body, idempotencyKey);
  }
  @StableHttpOperation('WorkoutsController', 'createFromTemplate', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @Post('from-template')
  @ApiCreatedResponse({ schema: workoutResponseSchema })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Required. Reuse the same key and exact request for retries.',
  })
  createFromTemplate(
    @CurrentUser() actor: WorkoutActor,
    @Body({ schema: createWorkoutFromTemplateSchema }) body: CreateWorkoutFromTemplateInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.workoutsService.createFromTemplate(actor, body, idempotencyKey);
  }
  @StableHttpOperation('WorkoutsController', 'createFromSharedTemplate', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @Post('from-shared-template')
  @ApiCreatedResponse({ schema: workoutResponseSchema })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Required. Reuse the same key and exact request for retries.',
  })
  createFromSharedTemplate(
    @CurrentUser() actor: WorkoutActor,
    @Body({ schema: createWorkoutFromSharedTemplateSchema })
    body: CreateWorkoutFromSharedTemplateInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.workoutsService.createFromSharedTemplate(actor, body, idempotencyKey);
  }
}
