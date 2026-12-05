import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { Body, Controller, Get, Patch, Post, Version, VERSION_NEUTRAL } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import {
  nullable,
  objectSchema,
  trainerApplicationOwnResponseSchema,
} from '#infra/openapi/response-contracts';

import {
  trainerApplicationInputSchema,
  type TrainerApplicationInput,
  TrainerApplicationsService,
} from '#core/trainer-onboarding/public-api';

type Actor = { id: string };

@ApiTags('Trainer applications')
@ApiBearerAuth('accessToken')
@ApiCookieAuth('sessionCookie')
@Controller('trainer-applications')
@Authenticate()
export class TrainerApplicationsController {
  constructor(private readonly service: TrainerApplicationsService) {}

  @Get('me')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerApplicationsController_findMine', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({
    schema: objectSchema({ application: nullable(trainerApplicationOwnResponseSchema) }),
  })
  async findMine(@CurrentUser() user: Actor) {
    return { application: await this.service.findMine(user.id) };
  }

  @Post()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerApplicationsController_submit', summary: undefined })
  @RateLimit('auth')
  @ApiCreatedResponse({ schema: trainerApplicationOwnResponseSchema })
  submit(
    @CurrentUser() user: Actor,
    @Body({ schema: trainerApplicationInputSchema }) input: TrainerApplicationInput,
  ) {
    return this.service.submit(user.id, input);
  }

  @Patch('me')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'TrainerApplicationsController_updateMine', summary: undefined })
  @RateLimit('auth')
  @ApiOkResponse({ schema: trainerApplicationOwnResponseSchema })
  updateMine(
    @CurrentUser() user: Actor,
    @Body({ schema: trainerApplicationInputSchema }) input: TrainerApplicationInput,
  ) {
    return this.service.updateMine(user.id, input);
  }
}
