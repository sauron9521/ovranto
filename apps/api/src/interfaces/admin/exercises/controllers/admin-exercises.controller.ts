import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminCookieRoute } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { readAdminTotpSessionId } from '#common/auth/admin-cookie-evidence';
import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import {
  AuthNoStoreInterceptor,
  LegacyAdminCatalogSessionAuthority,
} from '#core/authentication/public-api';
import {
  ExercisesService,
  type AdminExerciseWriteCheck,
  type CreateGlobalExerciseDto,
  type UpdateGlobalExerciseDto,
  createGlobalExerciseSchema,
  updateGlobalExerciseSchema,
  exerciseIdSchema,
} from '#core/exercises/public-api';
import {
  archivedExerciseResponseSchema,
  exerciseResponseSchema,
} from '#infra/openapi/response-contracts';

import { AdminExerciseAuthorizationPolicy } from '../policies/admin-exercise-authorization.policy.js';

type AdminRequest = { user?: unknown; session?: unknown; headers: Record<string, unknown> };

@ApiTags('Admin exercises')
@ApiCookieAuth('adminSessionCookie')
@Controller('admin/exercises')
@AdminCookieRoute()
@Authenticate({ providers: [AdminSessionCookieProvider] })
@UseGuards(AdminOriginGuard, AdminSessionPurposeGuard)
@UseInterceptors(AuthNoStoreInterceptor)
@ApiUnauthorizedResponse({ description: 'Valid dedicated Admin cookie required' })
@ApiForbiddenResponse({
  description: 'Verified TOTP, trusted Origin and current catalog permission required',
})
export class AdminExercisesController {
  constructor(
    private readonly exercises: ExercisesService,
    private readonly authority: LegacyAdminCatalogSessionAuthority,
    private readonly authorization: AuthorizationService,
  ) {}

  private async admit(principal: HttpAuthorizationPrincipal | null, request: AdminRequest) {
    const sessionId = readAdminTotpSessionId(request, request.user, request.session);
    // The existing AdminOriginGuard ensures exact trusted Origin whenever present.
    // Require it on these new mutation-only routes, in addition to cookie CSRF.
    if (principal?.realm !== 'admin' || !sessionId || typeof request.headers.origin !== 'string') {
      throw new ForbiddenException('Administrative MFA session required');
    }
    await this.authorization.authorize(AdminExerciseAuthorizationPolicy, 'requireTotp', principal);
    const actor = { id: principal.id, role: 'ADMIN' as const };
    const check: AdminExerciseWriteCheck = (tx, actorId) => {
      if (actorId !== actor.id) throw new ForbiddenException('Administrative MFA session required');
      return this.authority.assertForWrite(tx, actorId, sessionId);
    };
    return { actor, check };
  }

  @Post()
  @Version([VERSION_NEUTRAL, '1'])
  @StableHttpOperation('AdminExercisesController', 'create', 'Admin exercises')
  @AuthorizeAfterValidation('admin')
  @ApiCreatedResponse({ schema: exerciseResponseSchema })
  async create(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Req() request: AdminRequest,
    @Body({ schema: createGlobalExerciseSchema }) body: CreateGlobalExerciseDto,
  ) {
    const { actor, check } = await this.admit(principal, request);
    return this.exercises.create(actor, body, check);
  }

  @Patch(':id')
  @Version([VERSION_NEUTRAL, '1'])
  @StableHttpOperation('AdminExercisesController', 'update', 'Admin exercises')
  @AuthorizeAfterValidation('admin')
  @ApiOkResponse({ schema: exerciseResponseSchema })
  async update(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Req() request: AdminRequest,
    @Param('id', { schema: exerciseIdSchema }) id: string,
    @Body({ schema: updateGlobalExerciseSchema }) body: UpdateGlobalExerciseDto,
  ) {
    const { actor, check } = await this.admit(principal, request);
    return this.exercises.update(id, actor, body, check);
  }

  @Delete(':id')
  @Version([VERSION_NEUTRAL, '1'])
  @StableHttpOperation('AdminExercisesController', 'archive', 'Admin exercises')
  @AuthorizeAfterValidation('admin')
  @ApiOkResponse({ schema: archivedExerciseResponseSchema })
  async archive(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Req() request: AdminRequest,
    @Param('id', { schema: exerciseIdSchema }) id: string,
  ) {
    const { actor, check } = await this.admit(principal, request);
    return this.exercises.archive(id, actor, check);
  }
}
