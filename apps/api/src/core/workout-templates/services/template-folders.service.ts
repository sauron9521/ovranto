import { Injectable } from '@nestjs/common';
import type {
  CreateTemplateFolderDto,
  TemplateFolderListDto,
  ReorderTemplateFoldersDto,
} from '../dto/template-folder.dto.js';
import { TemplateFoldersRepository } from '../repositories/template-folders.repository.js';

@Injectable()
export class TemplateFoldersService {
  constructor(private readonly repository: TemplateFoldersRepository) {}
  list(ownerId: string, query: TemplateFolderListDto) {
    return this.repository.list(ownerId, query);
  }
  findOne(ownerId: string, id: string) {
    return this.repository.findOne(ownerId, id);
  }
  create(ownerId: string, input: CreateTemplateFolderDto) {
    return this.repository.create(ownerId, input.name);
  }
  update(ownerId: string, id: string, input: CreateTemplateFolderDto) {
    return this.repository.update(ownerId, id, input.name);
  }
  archive(ownerId: string, id: string) {
    return this.repository.archive(ownerId, id);
  }
  reorder(ownerId: string, input: ReorderTemplateFoldersDto) {
    return this.repository.reorder(ownerId, input);
  }
}
