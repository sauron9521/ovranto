import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { authorizeInvitationActor } from '../policies/invitation-actor-authorization.policy.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';

import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { authorizeRelationshipParticipant } from '../policies/relationship-participant-authorization.policy.js';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiTags,
  ApiOkResponse,
  ApiOperation,
  ApiCreatedResponse,
} from '@nestjs/swagger';
import {
  trainerAthleteResponseSchema,
  trainerAthletePublicResponseSchema,
  trainerAthleteListResponseSchema,
} from '#infra/openapi/response-contracts';

import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import {
  TrainerAthletesService,
  type TrainerAthleteActor,
  trainerAthleteIdSchema,
  type CreateTrainerAthleteDto,
  createTrainerAthleteSchema,
  type QueryTrainerAthletesDto,
  queryTrainerAthletesSchema,
  type TerminateTrainerAthleteDto,
  terminateTrainerAthleteSchema,
} from '#core/trainer-athlete-relationships/public-api';

@ApiTags('Trainer & Athlete Relationships')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('trainer-athletes')
@Authenticate()
export class TrainerAthletesController {
  constructor(
    private readonly trainerAthletesService: TrainerAthletesService,
    private readonly authorization: AuthorizationService,
  ) {}

  @AuthorizeAfterValidation('ordinary-actor')
  @Post()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_create', summary: undefined })
  @ApiCreatedResponse({ schema: trainerAthleteResponseSchema })
  async create(
    @CurrentUser() authenticatedActor: TrainerAthleteActor,
    @Body({ schema: createTrainerAthleteSchema })
    body: CreateTrainerAthleteDto,
  ) {
    const user = await authorizeInvitationActor(this.authorization, authenticatedActor);
    return this.trainerAthletesService.create(user, body);
  }

  @AuthorizeAfterValidation('ordinary-strict')
  @Get()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_findMany', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({ schema: trainerAthleteListResponseSchema })
  async findMany(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: queryTrainerAthletesSchema })
    query: QueryTrainerAthletesDto,
  ) {
    const user = await authorizeRelationshipParticipant(this.authorization, principal);
    return this.trainerAthletesService.findMany(user, query);
  }

  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':id')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_findOne', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({ schema: trainerAthletePublicResponseSchema })
  async findOne(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const user = await authorizeRelationshipParticipant(this.authorization, principal);
    return this.trainerAthletesService.findOne(id, user);
  }

  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':id/accept')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_accept', summary: undefined })
  @ApiOkResponse({ schema: trainerAthleteResponseSchema })
  @HttpCode(HttpStatus.OK)
  async accept(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const user = await authorizeRelationshipParticipant(this.authorization, principal);
    return this.trainerAthletesService.accept(id, user);
  }

  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':id/decline')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_decline', summary: undefined })
  @ApiOkResponse({ schema: trainerAthleteResponseSchema })
  @HttpCode(HttpStatus.OK)
  async decline(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
  ) {
    const user = await authorizeRelationshipParticipant(this.authorization, principal);
    return this.trainerAthletesService.decline(id, user);
  }

  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':id/cancel')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_cancel', summary: undefined })
  @ApiOkResponse({ schema: trainerAthletePublicResponseSchema })
  @HttpCode(HttpStatus.OK)
  async cancel(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: terminateTrainerAthleteSchema })
    body: TerminateTrainerAthleteDto,
  ) {
    const user = await authorizeRelationshipParticipant(this.authorization, principal);
    return this.trainerAthletesService.cancel(id, user, body ?? {});
  }

  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':id/terminate')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_terminate', summary: undefined })
  @ApiOkResponse({ schema: trainerAthletePublicResponseSchema })
  @HttpCode(HttpStatus.OK)
  async terminate(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: terminateTrainerAthleteSchema })
    body: TerminateTrainerAthleteDto,
  ) {
    const user = await authorizeRelationshipParticipant(this.authorization, principal);
    return this.trainerAthletesService.terminate(id, user, body ?? {});
  }
}
