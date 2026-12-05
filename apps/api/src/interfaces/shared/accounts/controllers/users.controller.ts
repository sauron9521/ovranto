import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Delete,
  UploadedFile,
  UseInterceptors,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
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

type UserActor = { id: string };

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
  ) {}

  @Get('me/capabilities')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_myCapabilities', summary: undefined })
  @RateLimit('read')
  @ApiOkResponse({
    description: 'Current database-derived account capabilities; does not authorize admin actions.',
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
  myCapabilities(@CurrentUser() user: UserActor) {
    return this.usersService.getAccountCapabilities(user.id);
  }

  @Get('me')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_me', summary: undefined })
  // Server route guards and browser profile reads share this endpoint. Normal
  // navigation must not exhaust the stricter default mutation budget.
  @RateLimit('read')
  @ApiOkResponse(accountResponse)
  me(@CurrentUser() user: UserActor) {
    return this.usersService.getMyAccount(user.id);
  }

  @Patch('me')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_updateMe', summary: undefined })
  @ApiOkResponse(accountResponse)
  updateMe(
    @CurrentUser() user: UserActor,
    @Body({ schema: updateMyProfileSchema })
    body: UpdateMyProfileDto,
  ) {
    return this.usersService.updateMe(user.id, body);
  }
  /** Locale preference is account-scoped, not a mutable personal profile attribute. */
  @Patch('me/preferences')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_updatePreferences', summary: undefined })
  @ApiOkResponse(accountResponse)
  updatePreferences(
    @CurrentUser() user: UserActor,
    @Body({ schema: updateMyPreferencesSchema }) body: UpdateMyPreferencesDto,
  ) {
    return this.usersService.updateMyPreferences(user.id, body);
  }

  @Get('me/preferences/workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_myWorkoutPreferences', summary: undefined })
  @RateLimit('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse(workoutPreferencesResponse)
  myWorkoutPreferences(@CurrentUser() user: UserActor) {
    return this.usersService.getMyWorkoutPreferences(user.id);
  }

  @Patch('me/preferences/workouts')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_updateWorkoutPreferences', summary: undefined })
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse(workoutPreferencesResponse)
  updateWorkoutPreferences(
    @CurrentUser() user: UserActor,
    @Body({ schema: updateMyWorkoutPreferencesSchema }) body: UpdateMyWorkoutPreferencesDto,
  ) {
    return this.usersService.updateMyWorkoutPreferences(user.id, body);
  }

  /** Retry-safe import of explicit device preferences; never replaces existing choices. */
  @Post('me/preferences/workouts/initialize')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_initializeWorkoutPreferences', summary: undefined })
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse(workoutPreferencesResponse)
  initializeWorkoutPreferences(
    @CurrentUser() user: UserActor,
    @Body({ schema: updateMyWorkoutPreferencesSchema }) body: UpdateMyWorkoutPreferencesDto,
  ) {
    return this.usersService.initializeMyWorkoutPreferences(user.id, body);
  }

  /** Multipart field: file. Returns the versioned, API-relative avatar URL. */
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
  uploadAvatar(@CurrentUser() user: UserActor, @UploadedFile() file?: AvatarUploadFile) {
    return this.avatarService.upload(user.id, file);
  }

  @Delete('me/avatar')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'UsersController_deleteAvatar', summary: undefined })
  @ApiOkResponse({
    description: 'Avatar removed; avatarUrl is null.',
    schema: avatarDeleteResponseSchema,
  })
  @HttpCode(HttpStatus.OK)
  @RateLimit('avatar')
  deleteAvatar(@CurrentUser() user: UserActor) {
    return this.avatarService.delete(user.id);
  }
}
