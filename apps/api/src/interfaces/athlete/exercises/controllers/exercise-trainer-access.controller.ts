import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import {
  exerciseTrainerAccessListResponseSchema,
  exerciseTrainerAccessResponseSchema,
} from '#infra/openapi/response-contracts';
import {
  ExerciseTrainerAccessService,
  type ExerciseActor,
  exerciseIdSchema,
  exerciseTrainerAccessIdSchema,
  grantExerciseTrainerAccessSchema,
  type GrantExerciseTrainerAccessDto,
} from '#core/exercises/public-api';

import { ExerciseTrainerAccessAuthorizationPolicy } from '../policies/exercise-trainer-access-authorization.policy.js';

// After DTO validation, admit the verified ordinary realm without granting
// access to any exercise or recipient trainer.
async function authorizeExerciseAccessManagement(
  authorization: AuthorizationService,
  principal: HttpAuthorizationPrincipal | null,
): Promise<ExerciseActor> {
  if (principal?.realm !== 'ordinary') {
    throw new ForbiddenException('Only athletes can share their personal exercises');
  }
  await authorization.authorize(
    ExerciseTrainerAccessAuthorizationPolicy,
    'requireManagePersonalExerciseAccess',
    principal,
  );
  return { id: principal.id, role: principal.role };
}

@ApiTags('Exercises')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Authenticate()
@Controller('exercises/:id/trainer-access')
export class ExerciseTrainerAccessController {
  constructor(
    private readonly accessService: ExerciseTrainerAccessService,
    private readonly authorization: AuthorizationService,
  ) {}

  @StableHttpOperation('ExerciseTrainerAccessController', 'list', 'Exercises')
  @AuthorizeAfterValidation('ordinary-strict')
  @Get()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOkResponse({ schema: exerciseTrainerAccessListResponseSchema })
  async list(
    @Param('id', { schema: exerciseIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const user = await authorizeExerciseAccessManagement(this.authorization, principal);
    return this.accessService.list(id, user);
  }

  @StableHttpOperation('ExerciseTrainerAccessController', 'grant', 'Exercises')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ schema: exerciseTrainerAccessResponseSchema })
  async grant(
    @Param('id', { schema: exerciseIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: grantExerciseTrainerAccessSchema })
    body: GrantExerciseTrainerAccessDto,
  ) {
    const user = await authorizeExerciseAccessManagement(this.authorization, principal);
    return this.accessService.grant(id, user, body.trainerId);
  }

  @StableHttpOperation('ExerciseTrainerAccessController', 'revoke', 'Exercises')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Delete(':trainerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @Param('id', { schema: exerciseIdSchema }) id: string,
    @Param('trainerId', { schema: exerciseTrainerAccessIdSchema })
    trainerId: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const user = await authorizeExerciseAccessManagement(this.authorization, principal);
    return this.accessService.revoke(id, user, trainerId);
  }
}
