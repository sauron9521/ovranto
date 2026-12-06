import { Injectable } from '@nestjs/common';
import type { GrantTemplateShareDto, TemplateShareListDto } from '../dto/template-share.dto.js';
import { TemplateSharesRepository } from '../repositories/template-shares.repository.js';

@Injectable()
export class TemplateSharesService {
  constructor(private readonly repository: TemplateSharesRepository) {}
  grant(actorId: string, input: GrantTemplateShareDto) {
    return this.repository.grant(actorId, input);
  }
  list(actorId: string, input: TemplateShareListDto) {
    return this.repository.list(actorId, input);
  }
  content(actorId: string, id: string) {
    return this.repository.content(actorId, id);
  }
  revoke(actorId: string, id: string) {
    return this.repository.revoke(actorId, id);
  }
}
