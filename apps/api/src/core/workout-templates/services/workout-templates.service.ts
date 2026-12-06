import { Injectable } from '@nestjs/common';
import { WorkoutTemplatesRepository } from '../repositories/workout-templates.repository.js';
import type {
  CreateWorkoutTemplateDto,
  UpdateWorkoutTemplateDto,
  MoveWorkoutTemplateDto,
  CloneWorkoutTemplateDto,
  ReorderWorkoutTemplatesDto,
  WorkoutTemplateListDto,
  ArchiveWorkoutTemplateDto,
} from '../dto/workout-template.dto.js';
@Injectable()
export class WorkoutTemplatesService {
  constructor(private readonly repository: WorkoutTemplatesRepository) {}
  list(ownerId: string, input: WorkoutTemplateListDto) {
    return this.repository.list(ownerId, input);
  }
  findOne(ownerId: string, id: string) {
    return this.repository.findOne(ownerId, id);
  }
  create(ownerId: string, input: CreateWorkoutTemplateDto) {
    return this.repository.create(ownerId, input);
  }
  update(ownerId: string, id: string, input: UpdateWorkoutTemplateDto) {
    return this.repository.update(ownerId, id, input);
  }
  move(ownerId: string, id: string, input: MoveWorkoutTemplateDto) {
    return this.repository.move(ownerId, id, input);
  }
  clone(ownerId: string, id: string, input: CloneWorkoutTemplateDto) {
    return this.repository.clone(ownerId, id, input);
  }
  archive(ownerId: string, id: string, input: ArchiveWorkoutTemplateDto) {
    return this.repository.archive(ownerId, id, input.expectedRevision);
  }
  reorder(ownerId: string, input: ReorderWorkoutTemplatesDto) {
    return this.repository.reorder(ownerId, input);
  }
}
