import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import {
  Body,
  Controller,
  ForbiddenException,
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

import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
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

import { WorkoutEditAuthorizationPolicy } from '../policies/workout-edit-authorization.policy.js';
import { WorkoutCreationAuthorizationPolicy } from '../policies/workout-creation-authorization.policy.js';
import { WorkoutLifecycleAuthorizationPolicy } from '../policies/workout-lifecycle-authorization.policy.js';
import { WorkoutReadAuthorizationPolicy } from '../policies/workout-read-authorization.policy.js';

// Run after existing DTO validation. This admits only a verified ordinary
// realm; the service must still read fresh capabilities and scope ownership.
async function authorizePersonalRead(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<WorkoutActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Only athletes can manage personal workouts');
  }
  await authorization.authorize(
    WorkoutReadAuthorizationPolicy,
    'requireReadPersonalWorkouts',
    principal,
  );
  return { id: principal.id, role: principal.role };
}

// Separate write ability; no resource grant or replacement of transaction checks.
async function authorizePersonalTransition(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<WorkoutActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Only athletes can manage personal workouts');
  }
  await authorization.authorize(
    WorkoutLifecycleAuthorizationPolicy,
    'requireTransitionPersonalWorkout',
    principal,
  );
  return { id: principal.id, role: principal.role };
}

// Admission precedes service idempotency and transactional source validation.
async function authorizePersonalCreation(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<WorkoutActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Only athletes can manage personal workouts');
  }
  await authorization.authorize(
    WorkoutCreationAuthorizationPolicy,
    'requireCreatePersonalWorkout',
    principal,
  );
  return { id: principal.id, role: principal.role };
}

// Preserve DTO validation, current ownership and transactional revision checks.
async function authorizePersonalEdit(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<WorkoutActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Only athletes can manage personal workouts');
  }
  await authorization.authorize(
    WorkoutEditAuthorizationPolicy,
    'requireEditPersonalWorkout',
    principal,
  );
  return { id: principal.id, role: principal.role };
}

@ApiTags('Workouts')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('workouts')
@Authenticate()
export class WorkoutsController {
  constructor(
    private readonly workoutsService: WorkoutsService,
    private readonly authorization: AuthorizationService,
  ) {}

  @StableHttpOperation('WorkoutsController', 'create', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post()
  @ApiCreatedResponse({ schema: workoutResponseSchema })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Reuse the same key for retries of the same creation request.',
  })
  async create(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: createWorkoutSchema })
    body: CreateWorkoutDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const user = await authorizePersonalCreation(this.authorization, principal);
    return this.workoutsService.create(user, body, idempotencyKey);
  }

  @StableHttpOperation('WorkoutsController', 'findMany', 'Workouts', RATE_LIMIT_POLICIES.read)
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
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
  async findMany(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: queryWorkoutsSchema })
    query: QueryWorkoutsDto,
  ) {
    const user = await authorizePersonalRead(this.authorization, principal);
    return this.workoutsService.findMany(user, query);
  }

  @StableHttpOperation('WorkoutsController', 'findOne', 'Workouts', RATE_LIMIT_POLICIES.read)
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':id')
  @ApiOkResponse({ schema: workoutResponseSchema })
  async findOne(
    @Param('id', { schema: workoutIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const user = await authorizePersonalRead(this.authorization, principal);
    return this.workoutsService.findOne(id, user);
  }

  @StableHttpOperation(
    'WorkoutsController',
    'exportCompleted',
    'Workouts',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':id/export')
  @ApiOkResponse({ schema: workoutExportResponseSchema })
  async exportCompleted(
    @Param('id', { schema: workoutIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: workoutExportQuerySchema }) query: WorkoutExportQuery,
  ) {
    const user = await authorizePersonalRead(this.authorization, principal);
    return this.workoutsService.exportCompleted(id, user, query);
  }

  @StableHttpOperation('WorkoutsController', 'update', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':id')
  @ApiOkResponse({ schema: workoutResponseSchema })
  async update(
    @Param('id', { schema: workoutIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: updateWorkoutSchema })
    body: UpdateWorkoutDto,
  ) {
    const user = await authorizePersonalEdit(this.authorization, principal);
    return this.workoutsService.update(id, user, body);
  }

  @StableHttpOperation('WorkoutsController', 'start', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':id/start')
  @ApiOkResponse({ schema: workoutResponseSchema })
  @HttpCode(HttpStatus.OK)
  async start(
    @Param('id', { schema: workoutIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const user = await authorizePersonalTransition(this.authorization, principal);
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
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':id/sets/:setId')
  @ApiOkResponse({ schema: workoutSetResponseSchema })
  async updateSet(
    @Param('id', { schema: workoutIdSchema }) workoutId: string,
    @Param('setId', { schema: workoutSetIdSchema }) setId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: updateWorkoutSetSchema })
    body: UpdateWorkoutSetDto,
  ) {
    const user = await authorizePersonalEdit(this.authorization, principal);
    return this.workoutsService.updateSet(workoutId, setId, user, body);
  }

  @StableHttpOperation('WorkoutsController', 'complete', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':id/complete')
  @ApiOkResponse({ schema: workoutResponseSchema })
  @HttpCode(HttpStatus.OK)
  async complete(
    @Param('id', { schema: workoutIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const user = await authorizePersonalTransition(this.authorization, principal);
    return this.workoutsService.complete(id, user);
  }

  @StableHttpOperation('WorkoutsController', 'cancel', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':id/cancel')
  @ApiOkResponse({ schema: workoutResponseSchema })
  @HttpCode(HttpStatus.OK)
  async cancel(
    @Param('id', { schema: workoutIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const user = await authorizePersonalTransition(this.authorization, principal);
    return this.workoutsService.cancel(id, user);
  }

  @StableHttpOperation('WorkoutsController', 'createFromProgram', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post('from-program')
  @ApiCreatedResponse({ schema: workoutResponseSchema })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Reuse the same key for retries of the same creation request.',
  })
  async createFromProgram(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: createWorkoutFromProgramSchema })
    body: CreateWorkoutFromProgramInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const actor = await authorizePersonalCreation(this.authorization, principal);
    return this.workoutsService.createFromProgram(actor, body, idempotencyKey);
  }
  @StableHttpOperation('WorkoutsController', 'createFromTemplate', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post('from-template')
  @ApiCreatedResponse({ schema: workoutResponseSchema })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Required. Reuse the same key and exact request for retries.',
  })
  async createFromTemplate(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: createWorkoutFromTemplateSchema }) body: CreateWorkoutFromTemplateInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const actor = await authorizePersonalCreation(this.authorization, principal);
    return this.workoutsService.createFromTemplate(actor, body, idempotencyKey);
  }
  @StableHttpOperation('WorkoutsController', 'createFromSharedTemplate', 'Workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post('from-shared-template')
  @ApiCreatedResponse({ schema: workoutResponseSchema })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Required. Reuse the same key and exact request for retries.',
  })
  async createFromSharedTemplate(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: createWorkoutFromSharedTemplateSchema })
    body: CreateWorkoutFromSharedTemplateInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const actor = await authorizePersonalCreation(this.authorization, principal);
    return this.workoutsService.createFromSharedTemplate(actor, body, idempotencyKey);
  }
}
