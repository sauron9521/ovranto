import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { authorizeNotificationOwner } from '../policies/notification-owner-authorization.policy.js';
import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiHeader,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { UsersService } from '#core/accounts/public-api';
import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import {
  NotificationInboxService,
  inboxEventTypes,
  notificationInboxQuerySchema,
  type NotificationInboxQuery,
} from '#core/notifications/public-api';
import {
  arraySchema,
  dateTimeSchema,
  integerSchema,
  nullable,
  objectSchema,
  stringSchema,
  uuidSchema,
} from '#infra/openapi/response-contracts';

const emptyQuery = z.strictObject({});
const baseNotification = objectSchema({
  id: uuidSchema,
  type: { type: 'string', enum: [...inboxEventTypes] },
  category: { type: 'string', enum: ['ACCOUNT', 'TRAINER', 'PROGRAM'] },
  templateKey: { type: 'string', enum: [...inboxEventTypes] },
  createdAt: dateTimeSchema,
  readAt: nullable(dateTimeSchema),
});
const notification = {
  ...baseNotification,
  properties: {
    ...baseNotification.properties,
    target: objectSchema({
      kind: { type: 'string', enum: ['PROGRAM_ASSIGNMENT', 'TRAINER_RELATIONSHIP'] },
      id: uuidSchema,
    }),
  },
};

// An optional cache-owner fence is not an authentication credential. The
// authenticated principal remains the only recipient passed to the service.
function assertExpectedOwner(userId: string, expectedOwner?: string) {
  if (expectedOwner !== undefined && expectedOwner !== userId) {
    throw new ConflictException('Notification account changed');
  }
}

const ApiInboxOwner = () =>
  ApiHeader({
    name: 'x-inbox-owner',
    required: false,
    description:
      'Expected authenticated account ID; mismatch rejects the request before any Inbox access.',
  });

const ApiInboxAudience = () =>
  ApiHeader({
    name: 'x-inbox-audience',
    required: false,
    description:
      'Optional trainer surface guard. When trainer is supplied, current trainer capability is required; records remain USER-scoped.',
    enum: ['trainer'],
  });

@ApiTags('Notifications')
@ApiForbiddenResponse({
  description: 'Current trainer capability is required for trainer audience',
})
@ApiConflictResponse({ description: 'Expected account differs from authenticated account' })
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('notifications')
@Authenticate()
export class NotificationInboxController {
  constructor(
    private readonly service: NotificationInboxService,
    private readonly users: UsersService,
    private readonly authorization: AuthorizationService,
  ) {}

  private withAudience<T>(
    userId: string,
    audience: string | undefined,
    run: () => Promise<T>,
  ): Promise<T> {
    if (audience === undefined) return run();
    if (audience !== 'trainer') throw new BadRequestException('Invalid notification audience');
    return this.users.getAccountCapabilities(userId).then((grants) => {
      if (!grants.trainer || grants.admin)
        throw new ForbiddenException('Current trainer approval is required');
      return run();
    });
  }

  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'NotificationInboxController_list', summary: undefined })
  @AuthorizeAfterValidation('ordinary-owner')
  @Get()
  @ApiInboxOwner()
  @ApiInboxAudience()
  @RateLimit('read')
  @ApiOkResponse({
    schema: objectSchema({ data: arraySchema(notification), nextCursor: nullable(stringSchema) }),
  })
  list(
    @CurrentUser('id') userId: string,
    @Query({ schema: notificationInboxQuerySchema }) query: NotificationInboxQuery,
    @Headers('x-inbox-owner') expectedOwner?: string,
    @Headers('x-inbox-audience') audience?: string,
  ) {
    assertExpectedOwner(userId, expectedOwner);
    return this.withAudience(userId, audience, async () => {
      await authorizeNotificationOwner(this.authorization, userId);
      return this.service.list(userId, query);
    });
  }

  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'NotificationInboxController_unreadCount', summary: undefined })
  @AuthorizeAfterValidation('ordinary-owner')
  @Get('unread-count')
  @ApiInboxOwner()
  @ApiInboxAudience()
  @RateLimit('read')
  @ApiOkResponse({ schema: objectSchema({ count: integerSchema }) })
  unreadCount(
    @CurrentUser('id') userId: string,
    @Query({ schema: emptyQuery }) _query: Record<string, never>,
    @Headers('x-inbox-owner') expectedOwner?: string,
    @Headers('x-inbox-audience') audience?: string,
  ) {
    assertExpectedOwner(userId, expectedOwner);
    return this.withAudience(userId, audience, async () => {
      await authorizeNotificationOwner(this.authorization, userId);
      return this.service.unreadCount(userId);
    });
  }

  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'NotificationInboxController_detail', summary: undefined })
  @AuthorizeAfterValidation('ordinary-owner')
  @Get(':id')
  @ApiInboxOwner()
  @ApiInboxAudience()
  @RateLimit('read')
  @ApiOkResponse({ schema: notification })
  detail(
    @CurrentUser('id') userId: string,
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: emptyQuery }) _query: Record<string, never>,
    @Headers('x-inbox-owner') expectedOwner?: string,
    @Headers('x-inbox-audience') audience?: string,
  ) {
    assertExpectedOwner(userId, expectedOwner);
    return this.withAudience(userId, audience, async () => {
      await authorizeNotificationOwner(this.authorization, userId);
      return this.service.detail(userId, id);
    });
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Patch(':id/read')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'NotificationInboxController_markRead', summary: undefined })
  @ApiInboxOwner()
  @ApiInboxAudience()
  @ApiOkResponse({ schema: notification })
  markRead(
    @CurrentUser('id') userId: string,
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: emptyQuery }) _query: Record<string, never>,
    @Headers('x-inbox-owner') expectedOwner?: string,
    @Headers('x-inbox-audience') audience?: string,
  ) {
    assertExpectedOwner(userId, expectedOwner);
    return this.withAudience(userId, audience, async () => {
      await authorizeNotificationOwner(this.authorization, userId);
      return this.service.markRead(userId, id);
    });
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Post('read-all')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'NotificationInboxController_markAllRead', summary: undefined })
  @ApiInboxOwner()
  @ApiInboxAudience()
  @HttpCode(204)
  @ApiNoContentResponse()
  markAllRead(
    @CurrentUser('id') userId: string,
    @Query({ schema: emptyQuery }) _query: Record<string, never>,
    @Headers('x-inbox-owner') expectedOwner?: string,
    @Headers('x-inbox-audience') audience?: string,
  ) {
    assertExpectedOwner(userId, expectedOwner);
    return this.withAudience(userId, audience, async () => {
      await authorizeNotificationOwner(this.authorization, userId);
      return this.service.markAllRead(userId);
    });
  }
}
