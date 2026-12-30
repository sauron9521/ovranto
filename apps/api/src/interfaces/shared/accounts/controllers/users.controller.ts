import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Res,
  Delete,
  UploadedFile,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { restDurationPresets } from '@ovranto/domain';
import { RateLimit } from '#common/rate-limit/rate-limit.policies';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { authorizeAccountOwner } from '../policies/account-owner-authorization.policy.js';

import {
  AvatarSelfFacade,
  MAX_AVATAR_SIZE,
  UsersService,
  updateMyProfileSchema,
  updateMyPreferencesSchema,
  updateMyWorkoutPreferencesSchema,
  type AvatarUploadFile,
  type UpdateMyProfileDto,
  type UpdateMyPreferencesDto,
  type UpdateMyWorkoutPreferencesDto,
} from '#core/accounts/public-api';

import {
  avatarUploadResponseSchema,
  avatarDeleteResponseSchema,
} from '#infra/openapi/response-contracts';

const accountResponse = {
  description: 'Authenticated account and nullable profile. Never includes credentials.',
  schema: {
    type: 'object',
    required: [
      'id',
      'email',
      'emailVerified',
      'role',
      'preferredLocale',
      'createdAt',
      'updatedAt',
      'profile',
    ],
    properties: {
      id: { type: 'string', format: 'uuid' },
      email: { type: 'string', format: 'email' },
      emailVerified: { type: 'boolean' },
      role: { type: 'string', enum: ['ATHLETE', 'TRAINER', 'ADMIN'] },
      preferredLocale: { type: 'string', enum: ['uk', 'en'], nullable: true },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
      profile: {
        type: 'object',
        nullable: true,
        properties: {
          name: { type: 'string', nullable: true },
          firstName: { type: 'string', nullable: true },
          lastName: { type: 'string', nullable: true },
          displayName: { type: 'string', nullable: true },
          avatarUrl: { type: 'string', nullable: true },
          timezone: { type: 'string' },
          birthday: { type: 'string', format: 'date', nullable: true },
          height: { type: 'integer', nullable: true },
          weight: { type: 'number', nullable: true },
        },
      },
    },
  },
};

const workoutPreferencesResponse = {
  description: 'Stored account workout preferences; null means uninitialized.',
  schema: {
    type: 'object',
    required: ['autoRestTimer', 'restDurationSeconds'],
    additionalProperties: false,
    properties: {
      autoRestTimer: { type: 'boolean', nullable: true },
      restDurationSeconds: {
        type: 'integer',
        enum: [...restDurationPresets, null],
        nullable: true,
      },
    },
  },
};

@ApiTags('Users')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('users')
@Authenticate()
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly avatarService: AvatarSelfFacade,
    private readonly authorization: AuthorizationService,
  ) {}

  @AuthorizeAfterValidation('ordinary-owner')
  @Get('me/capabilities')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_myCapabilities', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({
    description: 'Current database-derived account capabilities; does not authorize admin actions.',
    headers: {
      'X-OVRANTO-Account-Id': {
        description: 'Authenticated account UUID, for binding same-request server-side reads.',
        schema: { type: 'string', format: 'uuid' },
      },
    },
    schema: {
      type: 'object',
      required: ['athlete', 'trainer', 'admin'],
      additionalProperties: false,
      properties: {
        athlete: { type: 'boolean' },
        trainer: { type: 'boolean' },
        admin: { type: 'boolean' },
      },
    },
  })
  async myCapabilities(
    @CurrentUser('id') authenticatedId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const ownerId = await authorizeAccountOwner(this.authorization, authenticatedId);
    const grants = await this.usersService.getAccountCapabilities(ownerId);
    // Same authenticated, freshly checked account, without adding profile fields
    // to the established capabilities JSON contract.
    response.setHeader('X-OVRANTO-Account-Id', ownerId);
    return grants;
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Get('me')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_me', summary: undefined })
  // Server route guards and browser profile reads share this endpoint. Normal
  // navigation must not exhaust the stricter default mutation budget.
  @RateLimit('read')
  @ApiOkResponse(accountResponse)
  async me(@CurrentUser('id') authenticatedId: string) {
    const ownerId = await authorizeAccountOwner(this.authorization, authenticatedId);
    return this.usersService.getMyAccount(ownerId);
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Patch('me')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_updateMe', summary: undefined })
  @ApiOkResponse(accountResponse)
  async updateMe(
    @CurrentUser('id') authenticatedId: string,
    @Body({ schema: updateMyProfileSchema })
    body: UpdateMyProfileDto,
  ) {
    const ownerId = await authorizeAccountOwner(this.authorization, authenticatedId);
    return this.usersService.updateMe(ownerId, body);
  }
  /** Locale preference is account-scoped, not a mutable personal profile attribute. */
  @AuthorizeAfterValidation('ordinary-owner')
  @Patch('me/preferences')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_updatePreferences', summary: undefined })
  @ApiOkResponse(accountResponse)
  async updatePreferences(
    @CurrentUser('id') authenticatedId: string,
    @Body({ schema: updateMyPreferencesSchema }) body: UpdateMyPreferencesDto,
  ) {
    const ownerId = await authorizeAccountOwner(this.authorization, authenticatedId);
    return this.usersService.updateMyPreferences(ownerId, body);
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Get('me/preferences/workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_myWorkoutPreferences', summary: undefined })
  @RateLimit('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse(workoutPreferencesResponse)
  async myWorkoutPreferences(@CurrentUser('id') authenticatedId: string) {
    const ownerId = await authorizeAccountOwner(this.authorization, authenticatedId);
    return this.usersService.getMyWorkoutPreferences(ownerId);
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Patch('me/preferences/workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_updateWorkoutPreferences', summary: undefined })
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse(workoutPreferencesResponse)
  async updateWorkoutPreferences(
    @CurrentUser('id') authenticatedId: string,
    @Body({ schema: updateMyWorkoutPreferencesSchema }) body: UpdateMyWorkoutPreferencesDto,
  ) {
    const ownerId = await authorizeAccountOwner(this.authorization, authenticatedId);
    return this.usersService.updateMyWorkoutPreferences(ownerId, body);
  }

  /** Retry-safe import of explicit device preferences; never replaces existing choices. */
  @AuthorizeAfterValidation('ordinary-owner')
  @Post('me/preferences/workouts/initialize')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_initializeWorkoutPreferences', summary: undefined })
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse(workoutPreferencesResponse)
  async initializeWorkoutPreferences(
    @CurrentUser('id') authenticatedId: string,
    @Body({ schema: updateMyWorkoutPreferencesSchema }) body: UpdateMyWorkoutPreferencesDto,
  ) {
    const ownerId = await authorizeAccountOwner(this.authorization, authenticatedId);
    return this.usersService.initializeMyWorkoutPreferences(ownerId, body);
  }

  /** Multipart field: file. Returns the versioned, API-relative avatar URL. */
  @AuthorizeAfterValidation('ordinary-owner')
  @Post('me/avatar')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_uploadAvatar', summary: undefined })
  @ApiOkResponse({
    description: 'Stored API-relative avatar URL.',
    schema: avatarUploadResponseSchema,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @HttpCode(HttpStatus.OK)
  @RateLimit('avatar')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: MAX_AVATAR_SIZE,
        files: 1,
        fields: 0,
        parts: 1,
      },
    }),
  )
  async uploadAvatar(
    @CurrentUser('id') authenticatedId: string,
    @UploadedFile() file?: AvatarUploadFile,
  ) {
    const ownerId = await authorizeAccountOwner(this.authorization, authenticatedId);
    return this.avatarService.upload(ownerId, file);
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Delete('me/avatar')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_deleteAvatar', summary: undefined })
  @ApiOkResponse({
    description: 'Avatar removed; avatarUrl is null.',
    schema: avatarDeleteResponseSchema,
  })
  @HttpCode(HttpStatus.OK)
  @RateLimit('avatar')
  async deleteAvatar(@CurrentUser('id') authenticatedId: string) {
    const ownerId = await authorizeAccountOwner(this.authorization, authenticatedId);
    return this.avatarService.delete(ownerId);
  }
}
