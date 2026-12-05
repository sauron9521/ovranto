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
  constructor(private readonly trainerAthletesService: TrainerAthletesService) {}

  @Post()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_create', summary: undefined })
  @ApiCreatedResponse({ schema: trainerAthleteResponseSchema })
  create(
    @CurrentUser() user: TrainerAthleteActor,
    @Body({ schema: createTrainerAthleteSchema })
    body: CreateTrainerAthleteDto,
  ) {
    return this.trainerAthletesService.create(user, body);
  }

  @Get()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_findMany', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({ schema: trainerAthleteListResponseSchema })
  findMany(
    @CurrentUser() user: TrainerAthleteActor,
    @Query({ schema: queryTrainerAthletesSchema })
    query: QueryTrainerAthletesDto,
  ) {
    return this.trainerAthletesService.findMany(user, query);
  }

  @Get(':id')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_findOne', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({ schema: trainerAthletePublicResponseSchema })
  findOne(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentUser() user: TrainerAthleteActor,
  ) {
    return this.trainerAthletesService.findOne(id, user);
  }

  @Post(':id/accept')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_accept', summary: undefined })
  @ApiOkResponse({ schema: trainerAthleteResponseSchema })
  @HttpCode(HttpStatus.OK)
  accept(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentUser() user: TrainerAthleteActor,
  ) {
    return this.trainerAthletesService.accept(id, user);
  }

  @Post(':id/decline')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_decline', summary: undefined })
  @ApiOkResponse({ schema: trainerAthleteResponseSchema })
  @HttpCode(HttpStatus.OK)
  decline(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentUser() user: TrainerAthleteActor,
  ) {
    return this.trainerAthletesService.decline(id, user);
  }

  @Post(':id/cancel')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_cancel', summary: undefined })
  @ApiOkResponse({ schema: trainerAthletePublicResponseSchema })
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentUser() user: TrainerAthleteActor,
    @Body({ schema: terminateTrainerAthleteSchema })
    body: TerminateTrainerAthleteDto,
  ) {
    return this.trainerAthletesService.cancel(id, user, body ?? {});
  }

  @Post(':id/terminate')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerAthletesController_terminate', summary: undefined })
  @ApiOkResponse({ schema: trainerAthletePublicResponseSchema })
  @HttpCode(HttpStatus.OK)
  terminate(
    @Param('id', { schema: trainerAthleteIdSchema }) id: string,
    @CurrentUser() user: TrainerAthleteActor,
    @Body({ schema: terminateTrainerAthleteSchema })
    body: TerminateTrainerAthleteDto,
  ) {
    return this.trainerAthletesService.terminate(id, user, body ?? {});
  }
}
