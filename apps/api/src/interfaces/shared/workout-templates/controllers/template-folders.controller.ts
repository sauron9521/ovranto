import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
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
@ApiTags('Workout Templates')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Authenticate()
@Controller('template-folders')
export class TemplateFoldersController {
  constructor(
    private readonly service: TemplateFoldersService,
    private readonly authorization: AuthorizationService,
  ) {}
  @StableHttpOperation(
    'TemplateFoldersController',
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
    @Query({ schema: templateFolderListSchema }) query: TemplateFolderListDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.list(ownerId, query);
  }
  @StableHttpOperation('TemplateFoldersController', 'create', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Post()
  @ApiCreatedResponse({ schema: folder })
  async create(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: createTemplateFolderSchema }) body: CreateTemplateFolderDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.create(ownerId, body);
  }
  @StableHttpOperation('TemplateFoldersController', 'reorder', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch('reorder')
  @ApiOkResponse({ schema: ordered })
  async reorder(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Body({ schema: reorderTemplateFoldersSchema }) body: ReorderTemplateFoldersDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.reorder(ownerId, body);
  }
  @StableHttpOperation(
    'TemplateFoldersController',
    'findOne',
    'Workout Templates',
    RATE_LIMIT_POLICIES.read,
  )
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get(':id')
  @ApiOkResponse({ schema: folder })
  async findOne(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: templateFolderIdSchema }) id: string,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.findOne(ownerId, id);
  }
  @StableHttpOperation('TemplateFoldersController', 'update', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Patch(':id')
  @ApiOkResponse({ schema: folder })
  async update(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: templateFolderIdSchema }) id: string,
    @Body({ schema: updateTemplateFolderSchema }) body: CreateTemplateFolderDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.update(ownerId, id, body);
  }
  @StableHttpOperation('TemplateFoldersController', 'archive', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Delete(':id')
  @ApiOkResponse({ schema: folder })
  async archive(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: templateFolderIdSchema }) id: string,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireUseLibrary',
    );
    return this.service.archive(ownerId, id);
  }
}
