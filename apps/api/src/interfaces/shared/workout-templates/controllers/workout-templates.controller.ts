import { Authenticate, CurrentUser } from '@nestjs/authentication';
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

const decimal = nullable({
  type: 'string',
  description: 'Exact decimal serialized as a JSON string',
});
const set = objectSchema({
  id: uuidSchema,
  setNumber: integerSchema,
  setType: { type: 'string', enum: ['WARMUP', 'WORKING', 'DROP_SET', 'AMRAP'] },
  plannedReps: nullable(integerSchema),
  plannedWeightKg: decimal,
  plannedDurationSeconds: nullable(integerSchema),
  plannedDistanceMeters: decimal,
  restSeconds: nullable(integerSchema),
  targetRpe: decimal,
  targetRir: nullable(integerSchema),
  notes: nullable(stringSchema),
});
const exercise = objectSchema({
  id: uuidSchema,
  exerciseId: uuidSchema,
  exerciseNameSnapshot: stringSchema,
  exerciseTypeSnapshot: {
    type: 'string',
    enum: ['STRENGTH', 'CARDIO', 'MOBILITY', 'PLYOMETRIC', 'OTHER'],
  },
  sortOrder: integerSchema,
  notes: nullable(stringSchema),
  sets: arraySchema(set),
});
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
  template: objectSchema({ ...summaryFields, exercises: arraySchema(exercise) }),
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
type Actor = { id: string };

@ApiTags('Workout Templates')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Authenticate()
@Controller('workout-templates')
export class WorkoutTemplatesController {
  constructor(private readonly service: WorkoutTemplatesService) {}
  @StableHttpOperation('WorkoutTemplatesController', 'list', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Get()
  @ApiOkResponse({ schema: list })
  list(
    @CurrentUser() actor: Actor,
    @Query({ schema: workoutTemplateListSchema }) query: WorkoutTemplateListDto,
  ) {
    return this.service.list(actor.id, query);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'create', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Post()
  @ApiCreatedResponse({ schema: snapshot })
  create(
    @CurrentUser() actor: Actor,
    @Body({ schema: createWorkoutTemplateSchema }) body: CreateWorkoutTemplateDto,
  ) {
    return this.service.create(actor.id, body);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'reorder', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Patch('reorder')
  @ApiOkResponse({ schema: ordered })
  reorder(
    @CurrentUser() actor: Actor,
    @Body({ schema: reorderWorkoutTemplatesSchema }) body: ReorderWorkoutTemplatesDto,
  ) {
    return this.service.reorder(actor.id, body);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'findOne', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':id')
  @ApiOkResponse({ schema: snapshot })
  findOne(
    @CurrentUser() actor: Actor,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
  ) {
    return this.service.findOne(actor.id, id);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'update', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':id')
  @ApiOkResponse({ schema: snapshot })
  update(
    @CurrentUser() actor: Actor,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
    @Body({ schema: updateWorkoutTemplateSchema }) body: UpdateWorkoutTemplateDto,
  ) {
    return this.service.update(actor.id, id, body);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'move', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':id/move')
  @ApiOkResponse({ schema: snapshot })
  move(
    @CurrentUser() actor: Actor,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
    @Body({ schema: moveWorkoutTemplateSchema }) body: MoveWorkoutTemplateDto,
  ) {
    return this.service.move(actor.id, id, body);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'clone', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Post(':id/clone')
  @ApiCreatedResponse({ schema: snapshot })
  clone(
    @CurrentUser() actor: Actor,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
    @Body({ schema: cloneWorkoutTemplateSchema }) body: CloneWorkoutTemplateDto,
  ) {
    return this.service.clone(actor.id, id, body);
  }
  @StableHttpOperation('WorkoutTemplatesController', 'archive', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Delete(':id')
  @ApiOkResponse({ schema: snapshot })
  archive(
    @CurrentUser() actor: Actor,
    @Param('id', { schema: workoutTemplateIdSchema }) id: string,
    @Query({ schema: archiveWorkoutTemplateSchema }) query: ArchiveWorkoutTemplateDto,
  ) {
    return this.service.archive(actor.id, id, query);
  }
}
