import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { hasPrismaErrorCode } from '#infra/database/prisma-errors';
import { AdminAuditLogger } from '#common/audit/admin-audit.logger';
import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';

import type { TrainerReviewDecision } from '../dto/trainer-review.schemas.js';
import type { TrainerReviewAction } from '../domain/trainer-application.lifecycle.js';
import { TrainerReviewRepository } from '../repositories/trainer-review.repository.js';

export type Reviewer = { id: string; role: 'ATHLETE' | 'TRAINER' | 'ADMIN' };

@Injectable()
export class TrainerReviewService {
  constructor(
    private readonly repository: TrainerReviewRepository,
    private readonly config: ConfigService,
    private readonly audit: AdminAuditLogger,
  ) {}

  private assertOperator(reviewer: Reviewer): void {
    const trusted = parseOperatorSuperAdminIds(this.config.get<string>('SUPERADMIN_USER_IDS'));
    if (!hasAdminPermission(reviewer.role, 'admin.accounts.manage', reviewer.id, trusted)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
  }

  async findPending(reviewer: Reviewer) {
    this.assertOperator(reviewer);
    const pending = await this.repository.findPending(reviewer.id);
    if (pending === null) throw new ForbiddenException('Invalid reviewer');
    return pending;
  }

  async decide(
    applicationId: string,
    reviewer: Reviewer,
    action: TrainerReviewAction,
    input: TrainerReviewDecision,
  ) {
    this.assertOperator(reviewer);

    try {
      const result = await this.repository.decide(applicationId, reviewer.id, action, input.reason);

      if (result.kind === 'forbidden') throw new ForbiddenException('Invalid reviewer');
      if (result.kind === 'concurrent') {
        throw new ConflictException('Concurrent trainer application review');
      }
      if (result.kind === 'missing') throw new NotFoundException('Trainer application not found');
      if (result.kind === 'conflict') {
        throw new ConflictException('Trainer application is no longer eligible for this decision');
      }

      this.audit.record({
        permission: 'admin.accounts.manage',
        actorId: reviewer.id,
        targetId: applicationId,
        outcome: 'allowed',
      });
      return result.record;
    } catch (error: unknown) {
      // Serializable collisions and profile uniqueness conflicts fail closed.
      if (hasPrismaErrorCode(error, 'P2034', 'P2002')) {
        throw new ConflictException('Concurrent trainer application review');
      }
      throw error;
    }
  }
}
