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
  TemplateFoldersService,
  templateFolderIdSchema,
  createTemplateFolderSchema,
  updateTemplateFolderSchema,
  templateFolderListSchema,
  reorderTemplateFoldersSchema,
  type CreateTemplateFolderDto,
  type TemplateFolderListDto,
  type ReorderTemplateFoldersDto,
} from '#core/workout-templates/public-api';

const folder = objectSchema({
  id: uuidSchema,
  name: stringSchema,
  sortOrder: integerSchema,
  archivedAt: nullable(dateTimeSchema),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
});
const list = objectSchema({
  data: arraySchema(folder),
  meta: objectSchema({
    total: integerSchema,
    skip: integerSchema,
    take: integerSchema,
    totalPages: integerSchema,
  }),
});
const ordered = objectSchema({ data: arraySchema(folder) });
type Actor = { id: string };
@ApiTags('Workout Templates')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Authenticate()
@Controller('template-folders')
export class TemplateFoldersController {
  constructor(private readonly service: TemplateFoldersService) {}
  @StableHttpOperation(
    'TemplateFoldersController',
    'list',
    'Workout Templates',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get()
  @ApiOkResponse({ schema: list })
  list(
    @CurrentUser() actor: Actor,
    @Query({ schema: templateFolderListSchema }) query: TemplateFolderListDto,
  ) {
    return this.service.list(actor.id, query);
  }
  @StableHttpOperation('TemplateFoldersController', 'create', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Post()
  @ApiCreatedResponse({ schema: folder })
  create(
    @CurrentUser() actor: Actor,
    @Body({ schema: createTemplateFolderSchema }) body: CreateTemplateFolderDto,
  ) {
    return this.service.create(actor.id, body);
  }
  @StableHttpOperation('TemplateFoldersController', 'reorder', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Patch('reorder')
  @ApiOkResponse({ schema: ordered })
  reorder(
    @CurrentUser() actor: Actor,
    @Body({ schema: reorderTemplateFoldersSchema }) body: ReorderTemplateFoldersDto,
  ) {
    return this.service.reorder(actor.id, body);
  }
  @StableHttpOperation(
    'TemplateFoldersController',
    'findOne',
    'Workout Templates',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':id')
  @ApiOkResponse({ schema: folder })
  findOne(
    @CurrentUser() actor: Actor,
    @Param('id', { schema: templateFolderIdSchema }) id: string,
  ) {
    return this.service.findOne(actor.id, id);
  }
  @StableHttpOperation('TemplateFoldersController', 'update', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Patch(':id')
  @ApiOkResponse({ schema: folder })
  update(
    @CurrentUser() actor: Actor,
    @Param('id', { schema: templateFolderIdSchema }) id: string,
    @Body({ schema: updateTemplateFolderSchema }) body: CreateTemplateFolderDto,
  ) {
    return this.service.update(actor.id, id, body);
  }
  @StableHttpOperation('TemplateFoldersController', 'archive', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Delete(':id')
  @ApiOkResponse({ schema: folder })
  archive(
    @CurrentUser() actor: Actor,
    @Param('id', { schema: templateFolderIdSchema }) id: string,
  ) {
    return this.service.archive(actor.id, id);
  }
}
