import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import {
  ConflictException,
  ForbiddenException,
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
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiConflictResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import {
  AdminNotificationInboxService,
  adminNotificationInboxQuerySchema,
  type AdminNotificationInboxQuery,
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

import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { AdminInboxAuthorizationPolicy } from '../policies/admin-inbox-authorization.policy.js';

const emptyQuery = z.strictObject({});
const notification = objectSchema({
  id: uuidSchema,
  type: { type: 'string', enum: ['admin.trainer.review.required'] },
  category: { type: 'string', enum: ['ACCOUNT'] },
  templateKey: { type: 'string', enum: ['admin.trainer.review.required'] },
  createdAt: dateTimeSchema,
  readAt: nullable(dateTimeSchema),
});
function assertOwner(userId: string, expectedOwner?: string) {
  if (expectedOwner !== undefined && expectedOwner !== userId)
    throw new ConflictException('Notification account changed');
}
const ApiInboxOwner = () =>
  ApiHeader({
    name: 'x-inbox-owner',
    required: false,
    description: 'Expected authenticated admin account ID; mismatch rejects before Inbox access.',
  });
@ApiTags('Admin notifications')
@ApiConflictResponse({ description: 'Expected account differs from authenticated admin account' })
@ApiCookieAuth('adminSessionCookie')
@Controller('admin/notifications')
@AdminCookieRoute()
@Authenticate({ providers: [AdminSessionCookieProvider] })
@UseGuards(AdminOriginGuard, AdminSessionPurposeGuard)
export class AdminNotificationInboxController {
  constructor(
    private readonly service: AdminNotificationInboxService,
    private readonly authorization: AuthorizationService,
  ) {}

  // Keep validation and the stale-browser owner conflict ahead of the
  // permission decision. The repository still checks current authority
  // inside the transaction and scopes every query to the recipient.
  private async authorizeInbox(
    principal: HttpAuthorizationPrincipal | null,
    expectedOwner: string | undefined,
    ability: 'requireReadInbox' | 'requireMarkRead',
  ) {
    if (principal?.realm !== 'admin') {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    assertOwner(principal.id, expectedOwner);
    await this.authorization.authorize(AdminInboxAuthorizationPolicy, ability, principal);
    return principal.id;
  }

  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'AdminNotificationInboxController_list', summary: undefined })
  @AuthorizeAfterValidation('admin')
  @Get()
  @ApiInboxOwner()
  @RateLimit('read')
  @ApiOkResponse({
    schema: objectSchema({ data: arraySchema(notification), nextCursor: nullable(stringSchema) }),
  })
  async list(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: adminNotificationInboxQuerySchema }) query: AdminNotificationInboxQuery,
    @Headers('x-inbox-owner') expectedOwner?: string,
  ) {
    const userId = await this.authorizeInbox(principal, expectedOwner, 'requireReadInbox');
    return this.service.list(userId, query);
  }

  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'AdminNotificationInboxController_unreadCount', summary: undefined })
  @AuthorizeAfterValidation('admin')
  @Get('unread-count')
  @ApiInboxOwner()
  @RateLimit('read')
  @ApiOkResponse({ schema: objectSchema({ count: integerSchema }) })
  async unreadCount(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: emptyQuery }) _query: Record<string, never>,
    @Headers('x-inbox-owner') expectedOwner?: string,
  ) {
    const userId = await this.authorizeInbox(principal, expectedOwner, 'requireReadInbox');
    return this.service.unreadCount(userId);
  }

  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'AdminNotificationInboxController_detail', summary: undefined })
  @AuthorizeAfterValidation('admin')
  @Get(':id')
  @ApiInboxOwner()
  @RateLimit('read')
  @ApiOkResponse({ schema: notification })
  async detail(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: emptyQuery }) _query: Record<string, never>,
    @Headers('x-inbox-owner') expectedOwner?: string,
  ) {
    const userId = await this.authorizeInbox(principal, expectedOwner, 'requireReadInbox');
    return this.service.detail(userId, id);
  }

  @AuthorizeAfterValidation('admin')
  @Patch(':id/read')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'AdminNotificationInboxController_markRead', summary: undefined })
  @ApiInboxOwner()
  @ApiOkResponse({ schema: notification })
  async markRead(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: emptyQuery }) _query: Record<string, never>,
    @Headers('x-inbox-owner') expectedOwner?: string,
  ) {
    const userId = await this.authorizeInbox(principal, expectedOwner, 'requireMarkRead');
    return this.service.markRead(userId, id);
  }

  @AuthorizeAfterValidation('admin')
  @Post('read-all')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'AdminNotificationInboxController_markAllRead', summary: undefined })
  @ApiInboxOwner()
  @HttpCode(204)
  @ApiNoContentResponse()
  async markAllRead(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: emptyQuery }) _query: Record<string, never>,
    @Headers('x-inbox-owner') expectedOwner?: string,
  ) {
    const userId = await this.authorizeInbox(principal, expectedOwner, 'requireMarkRead');
    return this.service.markAllRead(userId);
  }
}
