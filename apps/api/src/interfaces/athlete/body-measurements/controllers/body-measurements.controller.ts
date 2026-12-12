import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Version,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { ForbiddenException } from '@nestjs/common';
import { projectAuthenticatedOwner } from '#common/authorization/authenticated-identity';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import {
  BodyMeasurementsService,
  BodyMeasurementStatisticsService,
  bodyMeasurementStatisticsQuerySchema,
  type BodyMeasurementStatisticsQueryDto,
  bodyMeasurementIdSchema,
  createBodyMeasurementSchema,
  queryBodyMeasurementsSchema,
  updateBodyMeasurementSchema,
  type CreateBodyMeasurementDto,
  type QueryBodyMeasurementsDto,
  type UpdateBodyMeasurementDto,
} from '#core/body-measurements/public-api';

import {
  bodyMeasurementResponseSchema,
  bodyMeasurementListResponseSchema,
} from '#infra/openapi/response-contracts';

import { BodyMeasurementOwnerAuthorizationPolicy } from '../policies/body-measurement-owner-authorization.policy.js';

// This owner-only contract intentionally does not consume the Athlete
// capability principal. @Authenticate and the existing ordinary providers
// establish the identity. Never take the ID from a client-controlled field.
async function authorizeMeasurementOwner(
  authorization: AuthorizationService,
  authenticatedId: unknown,
): Promise<string> {
  const owner = projectAuthenticatedOwner(authenticatedId);
  if (!owner) throw new ForbiddenException('Insufficient permissions');
  await authorization.authorize(
    BodyMeasurementOwnerAuthorizationPolicy,
    'requireAccessOwnMeasurements',
    owner,
  );
  return owner.id;
}

@Authenticate()
@ApiTags('Body Measurements')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Controller('body-measurements')
export class BodyMeasurementsController {
  constructor(
    private readonly service: BodyMeasurementsService,
    private readonly statisticsService: BodyMeasurementStatisticsService,
    private readonly authorization: AuthorizationService,
  ) {}

  @AuthorizeAfterValidation('ordinary-owner')
  @Post()
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'BodyMeasurementsController_create', summary: undefined })
  @ApiCreatedResponse({
    description: 'Created body measurement; metrics are numbers or null.',
    schema: bodyMeasurementResponseSchema,
  })
  async create(
    @CurrentUser('id') authenticatedId: string | undefined,
    @Body({ schema: createBodyMeasurementSchema }) input: CreateBodyMeasurementDto,
  ) {
    const ownerId = await authorizeMeasurementOwner(this.authorization, authenticatedId);
    return this.service.create(ownerId, input);
  }

  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'BodyMeasurementsController_findMany', summary: undefined })
  @AuthorizeAfterValidation('ordinary-owner')
  @Get()
  @ApiOkResponse({
    description: 'Paginated body measurement history.',
    schema: bodyMeasurementListResponseSchema,
  })
  async findMany(
    @CurrentUser('id') authenticatedId: string | undefined,
    @Query({ schema: queryBodyMeasurementsSchema }) query: QueryBodyMeasurementsDto,
  ) {
    const ownerId = await authorizeMeasurementOwner(this.authorization, authenticatedId);
    return this.service.findMany(ownerId, query);
  }

  /** Must appear before the dynamic :id route. */
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'BodyMeasurementsController_statistics', summary: undefined })
  @AuthorizeAfterValidation('ordinary-owner')
  @Get('statistics')
  @ApiOkResponse({
    description:
      'First/latest metric values, differences over 7/30/90 days and a UTC daily chart series.',
    schema: {
      type: 'object',
      required: ['metric', 'unit', 'range', 'asOf', 'overall', 'changes', 'series'],
      properties: {
        metric: {
          type: 'string',
          enum: ['weightKg', 'bodyFatPct', 'chestCm', 'waistCm', 'hipsCm', 'armCm', 'thighCm'],
        },
        unit: { type: 'string', enum: ['kg', '%', 'cm'] },
        range: { type: 'string', enum: ['7d', '30d', '90d'] },
        asOf: { type: 'string', format: 'date-time' },
        first: {
          type: 'object',
          nullable: true,
          properties: {
            id: { type: 'string', format: 'uuid' },
            measuredAt: { type: 'string', format: 'date-time' },
            value: { type: 'number' },
          },
        },
        latest: {
          type: 'object',
          nullable: true,
          properties: {
            id: { type: 'string', format: 'uuid' },
            measuredAt: { type: 'string', format: 'date-time' },
            value: { type: 'number' },
          },
        },
        overall: {
          type: 'object',
          properties: {
            delta: { type: 'number', nullable: true },
            percentChange: { type: 'number', nullable: true },
          },
        },
        changes: {
          type: 'object',
          description:
            'Keys: 7d, 30d, 90d. Each includes nullable baseline, delta and percentChange.',
          additionalProperties: true,
        },
        series: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              measuredAt: { type: 'string', format: 'date-time' },
              value: { type: 'number' },
            },
          },
        },
      },
    },
  })
  async statistics(
    @CurrentUser('id') authenticatedId: string | undefined,
    @Query({ schema: bodyMeasurementStatisticsQuerySchema })
    query: BodyMeasurementStatisticsQueryDto,
  ) {
    const ownerId = await authorizeMeasurementOwner(this.authorization, authenticatedId);
    return this.statisticsService.getStatistics(ownerId, query);
  }

  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'BodyMeasurementsController_findOne', summary: undefined })
  @AuthorizeAfterValidation('ordinary-owner')
  @Get(':id')
  @ApiOkResponse({ description: 'Body measurement.', schema: bodyMeasurementResponseSchema })
  async findOne(
    @CurrentUser('id') authenticatedId: string | undefined,
    @Param('id', { schema: bodyMeasurementIdSchema }) id: string,
  ) {
    const ownerId = await authorizeMeasurementOwner(this.authorization, authenticatedId);
    return this.service.findOne(ownerId, id);
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Patch(':id')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'BodyMeasurementsController_update', summary: undefined })
  @ApiOkResponse({
    description: 'Updated body measurement.',
    schema: bodyMeasurementResponseSchema,
  })
  async update(
    @CurrentUser('id') authenticatedId: string | undefined,
    @Param('id', { schema: bodyMeasurementIdSchema }) id: string,
    @Body({ schema: updateBodyMeasurementSchema }) input: UpdateBodyMeasurementDto,
  ) {
    const ownerId = await authorizeMeasurementOwner(this.authorization, authenticatedId);
    return this.service.update(ownerId, id, input);
  }

  @AuthorizeAfterValidation('ordinary-owner')
  @Delete(':id')
  @Version([VERSION_NEUTRAL, '1'])
  @ApiOperation({ operationId: 'BodyMeasurementsController_remove', summary: undefined })
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser('id') authenticatedId: string | undefined,
    @Param('id', { schema: bodyMeasurementIdSchema }) id: string,
  ) {
    const ownerId = await authorizeMeasurementOwner(this.authorization, authenticatedId);
    return this.service.remove(ownerId, id);
  }
}
