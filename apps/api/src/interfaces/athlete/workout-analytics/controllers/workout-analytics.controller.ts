import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Query,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import {
  WorkoutAnalyticsService,
  analyticsExerciseIdSchema,
  previousSetsQuerySchema,
  workoutAnalyticsQuerySchema,
  type WorkoutAnalyticsQuery,
  type WorkoutActor,
  previousWorkoutSetsResponseSchema,
  workoutAnalyticsExerciseResponseSchema,
  workoutAnalyticsPersonalRecordsResponseSchema,
  workoutAnalyticsSummaryResponseSchema,
} from '#core/workout-analytics/public-api';

import { WorkoutAnalyticsAuthorizationPolicy } from '../policies/workout-analytics-authorization.policy.js';

// Preserve validation precedence and the existing denial envelope. Admission
// alone does not establish current persisted Athlete capability.
async function authorizeAnalyticsRead(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<WorkoutActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Only athletes can manage personal workouts');
  }
  await authorization.authorize(
    WorkoutAnalyticsAuthorizationPolicy,
    'requireReadPersonalAnalytics',
    principal,
  );
  return { id: principal.id, role: principal.role };
}

@Authenticate()
@ApiTags('Workout Analytics')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller({ path: 'workout-analytics', version: [VERSION_NEUTRAL, '1'] })
export class WorkoutAnalyticsController {
  constructor(
    private readonly service: WorkoutAnalyticsService,
    private readonly authorization: AuthorizationService,
  ) {}

  @RateLimit('analytics')
  @ApiOperation({ operationId: 'WorkoutAnalyticsController_summary', summary: undefined })
  @AuthorizeAfterValidation('ordinary-strict')
  @Get('summary')
  @ApiOkResponse({ schema: workoutAnalyticsSummaryResponseSchema })
  async summary(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: workoutAnalyticsQuerySchema }) query: WorkoutAnalyticsQuery,
  ) {
    const actor = await authorizeAnalyticsRead(this.authorization, principal);
    return this.service.summary(actor, query);
  }

  @RateLimit('analytics')
  @ApiOperation({ operationId: 'WorkoutAnalyticsController_personalRecords', summary: undefined })
  @AuthorizeAfterValidation('ordinary-strict')
  @Get('personal-records')
  @ApiOkResponse({ schema: workoutAnalyticsPersonalRecordsResponseSchema })
  async personalRecords(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const actor = await authorizeAnalyticsRead(this.authorization, principal);
    return this.service.personalRecords(actor);
  }

  @RateLimit('analytics')
  @ApiOperation({ operationId: 'WorkoutAnalyticsController_previousSets', summary: undefined })
  @AuthorizeAfterValidation('ordinary-strict')
  @Get('exercises/:exerciseId/previous-sets')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ schema: previousWorkoutSetsResponseSchema })
  async previousSets(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('exerciseId', { schema: analyticsExerciseIdSchema }) exerciseId: string,
    @Query({ schema: previousSetsQuerySchema }) _query: Record<string, never>,
  ) {
    const actor = await authorizeAnalyticsRead(this.authorization, principal);
    return this.service.previousSets(actor, exerciseId);
  }

  @RateLimit('analytics')
  @ApiOperation({ operationId: 'WorkoutAnalyticsController_exercise', summary: undefined })
  @AuthorizeAfterValidation('ordinary-strict')
  @Get('exercises/:exerciseId')
  @ApiOkResponse({ schema: workoutAnalyticsExerciseResponseSchema })
  async exercise(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('exerciseId', { schema: analyticsExerciseIdSchema }) exerciseId: string,
    @Query({ schema: workoutAnalyticsQuerySchema }) query: WorkoutAnalyticsQuery,
  ) {
    const actor = await authorizeAnalyticsRead(this.authorization, principal);
    return this.service.exercise(actor, exerciseId, query);
  }
}
