import { templateExerciseResponseSchema } from '../template-prescription.response.js';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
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
type Actor = { id: string };

@ApiTags('Workout Templates')
@ApiCookieAuth('sessionCookie')
@ApiBearerAuth('accessToken')
@Authenticate()
@Controller('template-shares')
export class TemplateSharesController {
  constructor(private readonly service: TemplateSharesService) {}
  @StableHttpOperation('TemplateSharesController', 'grant', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Post()
  @ApiCreatedResponse({ schema: receipt })
  grant(
    @CurrentUser() actor: Actor,
    @Body({ schema: grantTemplateShareSchema }) input: GrantTemplateShareDto,
  ) {
    return this.service.grant(actor.id, input);
  }
  @StableHttpOperation('TemplateSharesController', 'list', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Get()
  @ApiOkResponse({ schema: list })
  list(
    @CurrentUser() actor: Actor,
    @Query({ schema: templateShareListSchema }) query: TemplateShareListDto,
  ) {
    return this.service.list(actor.id, query);
  }
  @StableHttpOperation('TemplateSharesController', 'revoke', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Delete(':id')
  @ApiOkResponse({ schema: receipt })
  revoke(@CurrentUser() actor: Actor, @Param('id', { schema: templateShareIdSchema }) id: string) {
    return this.service.revoke(actor.id, id);
  }
  @StableHttpOperation('TemplateSharesController', 'content', 'Workout Templates')
  @Version([VERSION_NEUTRAL, '1'])
  @Get(':id/content')
  @ApiOkResponse({ schema: content })
  content(@CurrentUser() actor: Actor, @Param('id', { schema: templateShareIdSchema }) id: string) {
    return this.service.content(actor.id, id);
  }
}
