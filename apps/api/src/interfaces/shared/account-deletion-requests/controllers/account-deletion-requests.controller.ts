import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { Body, Controller, Get, HttpCode, Post, Version, VERSION_NEUTRAL } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import {
  accountDeletionReceiptResponseSchema,
  accountDeletionStatusResponseSchema,
} from '#infra/openapi/response-contracts';
import {
  type AccountDeletionRequestInput,
  accountDeletionRequestSchema,
  AccountDeletionRequestsService,
} from '#core/account-deletion-requests/public-api';

@ApiTags('Users')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('users/me/account-deletion-request')
@Authenticate()
export class AccountDeletionRequestsController {
  constructor(private readonly requests: AccountDeletionRequestsService) {}

  @Get()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'AccountDeletionRequestsController_findOwn', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({ schema: accountDeletionStatusResponseSchema })
  findOwn(@CurrentUser('id') userId: string) {
    return this.requests.findOwn(userId);
  }

  @Post()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'AccountDeletionRequestsController_submit', summary: undefined })
  @HttpCode(200)
  @RateLimit('auth')
  @ApiOkResponse({ schema: accountDeletionReceiptResponseSchema })
  submit(
    @CurrentUser('id') userId: string,
    @Body({ schema: accountDeletionRequestSchema }) input: AccountDeletionRequestInput,
  ) {
    return this.requests.submit(userId, input);
  }
}
