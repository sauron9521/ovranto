import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import {
  CurrentSession,
  CurrentUser,
  SessionService,
  SignInService,
  type SessionRecord,
} from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { authorizeAuthOwner } from '../policies/auth-owner-authorization.policy.js';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { AuthNoStoreInterceptor } from '#core/authentication/public-api';
import { ApiOkResponse } from '@nestjs/swagger';
import { sessionListResponseSchema } from '#infra/openapi/response-contracts';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';

@UseInterceptors(AuthNoStoreInterceptor)
@Controller('auth')
export class SessionsController {
  constructor(
    private readonly sessionService: SessionService,
    private readonly signInService: SignInService,
    private readonly authorization: AuthorizationService,
  ) {}

  @StableHttpOperation('SessionsController', 'list', 'Sessions')
  @AuthorizeAfterValidation('ordinary-owner')
  @Get('sessions')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOkResponse({
    description: 'Safe session list, excluding credential and private metadata.',
    schema: sessionListResponseSchema,
  })
  async list(
    @CurrentUser('id') userId: string,
    @CurrentSession() current: SessionRecord | undefined,
  ) {
    const ownerId = await authorizeAuthOwner(this.authorization, userId);
    const sessions = await this.sessionService.list(ownerId);

    return sessions.map(({ id, createdAt, lastActiveAt, metadata }) => ({
      id,
      createdAt,
      lastActiveAt,
      userAgent: metadata?.userAgent ?? null,
      current: id === current?.id,
    }));
  }

  // A user may revoke only their own sessions.
  @StableHttpOperation('SessionsController', 'revoke', 'Sessions')
  @AuthorizeAfterValidation('ordinary-owner')
  @Delete('sessions/:id')
  @Version([VERSION_NEUTRAL, '1'])
  @HttpCode(204)
  async revoke(@CurrentUser('id') userId: string, @Param('id') id: string) {
    const ownerId = await authorizeAuthOwner(this.authorization, userId);
    if (!(await this.sessionService.revoke(id, { userId: ownerId }))) {
      throw new NotFoundException();
    }
  }

  @StableHttpOperation('SessionsController', 'signOutEverywhere', 'Sessions')
  @AuthorizeAfterValidation('ordinary-owner')
  @Post('sign-out-everywhere')
  @Version([VERSION_NEUTRAL, '1'])
  @HttpCode(204)
  async signOutEverywhere(@CurrentUser('id') userId: string): Promise<void> {
    const ownerId = await authorizeAuthOwner(this.authorization, userId);
    await this.signInService.signOutEverywhere(ownerId);
  }
}
