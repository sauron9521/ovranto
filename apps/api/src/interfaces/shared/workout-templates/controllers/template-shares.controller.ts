import { AuthorizeAfterValidation } from '#common/authorization/authorization-execution.decorator';
import { templateExerciseResponseSchema } from '../template-prescription.response.js';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CurrentAuthorizationPrincipal } from '#common/authorization/current-authorization-principal.decorator';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import {
  authorizeTemplateLibrary,
  authorizeTemplateShareOwner,
} from '../policies/template-library-authorization.policy.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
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
  TemplateSharesService,
  grantTemplateShareSchema,
  templateShareIdSchema,
  templateShareListSchema,
  type GrantTemplateShareDto,
  type TemplateShareListDto,
} from '#core/workout-templates/public-api';

const receipt = objectSchema({
  id: uuidSchema,
  templateId: uuidSchema,
  relationshipId: uuidSchema,
  trainerId: uuidSchema,
  athleteId: uuidSchema,
  revision: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  grantedAt: dateTimeSchema,
  revokedAt: nullable(dateTimeSchema),
  revokedById: nullable(uuidSchema),
});
const list = objectSchema({
  data: arraySchema(receipt),
  meta: objectSchema({
    total: integerSchema,
    skip: integerSchema,
    take: integerSchema,
    totalPages: integerSchema,
  }),
});
const content = objectSchema({
  shareId: uuidSchema,
  revision: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  title: stringSchema,
  notes: nullable(stringSchema),
  exercises: arraySchema(templateExerciseResponseSchema),
});

@ApiTags('Workout Templates')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Authenticate()
@Controller('template-shares')
export class TemplateSharesController {
  constructor(
    private readonly service: TemplateSharesService,
    private readonly authorization: AuthorizationService,
  ) {}
  @StableHttpOperation('TemplateSharesController', 'grant', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-owner')
  @Post()
  @ApiCreatedResponse({ schema: receipt })
  async grant(
    @CurrentUser('id') authenticatedId: string,
    @Body({ schema: grantTemplateShareSchema }) input: GrantTemplateShareDto,
  ) {
    const ownerId = await authorizeTemplateShareOwner(
      this.authorization,
      authenticatedId,
      'requireShareGrantOwner',
    );
    return this.service.grant(ownerId, input);
  }
  @StableHttpOperation('TemplateSharesController', 'list', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Get()
  @ApiOkResponse({ schema: list })
  async list(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Query({ schema: templateShareListSchema }) query: TemplateShareListDto,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireManageShares',
    );
    return this.service.list(ownerId, query);
  }
  @StableHttpOperation('TemplateSharesController', 'revoke', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-strict')
  @Delete(':id')
  @ApiOkResponse({ schema: receipt })
  async revoke(
    @CurrentAuthorizationPrincipal() principal: HttpAuthorizationPrincipal | null,
    @Param('id', { schema: templateShareIdSchema }) id: string,
  ) {
    const ownerId = await authorizeTemplateLibrary(
      this.authorization,
      principal,
      'requireManageShares',
    );
    return this.service.revoke(ownerId, id);
  }
  @StableHttpOperation('TemplateSharesController', 'content', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @AuthorizeAfterValidation('ordinary-owner')
  @Get(':id/content')
  @ApiOkResponse({ schema: content })
  async content(
    @CurrentUser('id') authenticatedId: string,
    @Param('id', { schema: templateShareIdSchema }) id: string,
  ) {
    const ownerId = await authorizeTemplateShareOwner(
      this.authorization,
      authenticatedId,
      'requireShareContentOwner',
    );
    return this.service.content(ownerId, id);
  }
}
