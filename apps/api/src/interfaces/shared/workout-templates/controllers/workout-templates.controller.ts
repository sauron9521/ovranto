import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { templateExerciseResponseSchema } from '../template-prescription.response.js';
import { Authenticate } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { authorizeTemplateLibrary } from '../policies/template-library-authorization.policy.js';
import {
  Body,
  Controller,
  Delete,
  Get,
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
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { StableHttpOperation } from '#common/http/stable-http-operation.decorator';
import { RATE_LIMIT_POLICIES } from '#common/rate-limit/rate-limit.policies';
import {
  arraySchema,
  dateTimeSchema,
  integerSchema,
  nullable,
  objectSchema,
  stringSchema,
  uuidSchema,
} from '#infra/openapi/response-contracts';
import {
  WorkoutTemplatesService,
  workoutTemplateIdSchema,
  createWorkoutTemplateSchema,
  updateWorkoutTemplateSchema,
  moveWorkoutTemplateSchema,
  cloneWorkoutTemplateSchema,
  archiveWorkoutTemplateSchema,
  workoutTemplateListSchema,
  reorderWorkoutTemplatesSchema,
  type CreateWorkoutTemplateDto,
  type UpdateWorkoutTemplateDto,
  type MoveWorkoutTemplateDto,
  type CloneWorkoutTemplateDto,
  type ArchiveWorkoutTemplateDto,
  type WorkoutTemplateListDto,
  type ReorderWorkoutTemplatesDto,
} from '#core/workout-templates/public-api';

const summaryFields = {
  id: uuidSchema,
  folderId: nullable(uuidSchema),
  title: stringSchema,
  notes: nullable(stringSchema),
  sortOrder: integerSchema,
  archivedAt: nullable(dateTimeSchema),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
};
const summary = objectSchema(summaryFields);
const snapshot = objectSchema({
  revision: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  template: objectSchema({
    ...summaryFields,
    exercises: arraySchema(templateExerciseResponseSchema),
  }),
});
const list = objectSchema({
  data: arraySchema(summary),
  meta: objectSchema({
    total: integerSchema,
    skip: integerSchema,
    take: integerSchema,
    totalPages: integerSchema,
  }),
});
const ordered = objectSchema({ data: arraySchema(summary) });

@ApiTags('Workout Templates')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Authenticate()
@Controller('workout-templates')
export class WorkoutTemplatesController {
  constructor(
    private readonly service: WorkoutTemplatesService,
    private readonly authorization: AuthorizationService,
  ) {}
  @StableHttpOperation(
    'WorkoutTemplatesController',
    'list',
    'Workout Templates',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get()
  @ApiOkResponse({ schema: list })
  async list(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: workoutTemplateListSchema }) query: WorkoutTemplateListDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.list(ownerId, query);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'create', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post()
  @ApiCreatedResponse({ schema: snapshot })
  async create(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: createWorkoutTemplateSchema }) body: CreateWorkoutTemplateDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.create(ownerId, body);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'reorder', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch('reorder')
  @ApiOkResponse({ schema: ordered })
  async reorder(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: reorderWorkoutTemplatesSchema }) body: ReorderWorkoutTemplatesDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.reorder(ownerId, body);
  }
  @StableHttpOperation(
    'WorkoutTemplatesController',
    'findOne',
    'Workout Templates',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':id')
  @ApiOkResponse({ schema: snapshot })
  async findOne(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.findOne(ownerId, id);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'update', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':id')
  @ApiOkResponse({ schema: snapshot })
  async update(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
    @Body({ schema: updateWorkoutTemplateSchema }) body: UpdateWorkoutTemplateDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.update(ownerId, id, body);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'move', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':id/move')
  @ApiOkResponse({ schema: snapshot })
  async move(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
    @Body({ schema: moveWorkoutTemplateSchema }) body: MoveWorkoutTemplateDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.move(ownerId, id, body);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'clone', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post(':id/clone')
  @ApiCreatedResponse({ schema: snapshot })
  async clone(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
    @Body({ schema: cloneWorkoutTemplateSchema }) body: CloneWorkoutTemplateDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.clone(ownerId, id, body);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'archive', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Delete(':id')
  @ApiOkResponse({ schema: snapshot })
  async archive(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
    @Query({ schema: archiveWorkoutTemplateSchema }) query: ArchiveWorkoutTemplateDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.archive(ownerId, id, query);
  }
}
