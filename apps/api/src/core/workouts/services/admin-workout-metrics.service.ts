import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { Prisma } from '#prisma/client';
import { legacyMembershipPermitsLockedOwner } from '#common/rbac/legacy-admin-membership.policy';
import { hasAdminPermission } from '#common/rbac/admin-permissions';
import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';
import {
  ACCOUNT_CAPABILITIES_READER,
  type AccountCapabilitiesReader,
} from '#core/accounts/public-api';
import { PrismaService } from '#infra/database/index';
import { WorkoutsRepository } from '../repositories/workouts.repository.js';

/** Internal-only aggregate. The caller must establish a trusted Admin session. */
@Injectable()
export class AdminWorkoutMetricsService {
  constructor(
    private readonly repository: WorkoutsRepository,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(ACCOUNT_CAPABILITIES_READER)
    private readonly capabilities: AccountCapabilitiesReader,
  ) {}

  async read(actor: { id: string; role: 'ATHLETE' | 'TRAINER' | 'ADMIN' }, asOf = new Date()) {
    const operators = parseOperatorSuperAdminIds(this.config.get('SUPERADMIN_USER_IDS'));
    if (!actor?.id || !hasAdminPermission(actor.role, 'admin.metrics.read', actor.id, operators)) {
      throw new ForbiddenException('Insufficient administrative permissions');
    }
    const operatorId = actor.id;
    return this.prisma.$transaction(
      async (tx) => {
        // Reuse Accounts' locked, current capability projection; do not
        // infer permission from the presented role or an old token.
        const current = await this.capabilities
          .getAccountCapabilitiesForWrite(tx, operatorId)
          .catch((error: unknown) => {
            if (error instanceof NotFoundException)
              throw new ForbiddenException('Insufficient administrative permissions');
            throw error;
          });
        if (
          !current.admin ||
          !(await legacyMembershipPermitsLockedOwner(tx, operatorId, 'admin.metrics.read'))
        )
          throw new ForbiddenException('Insufficient administrative permissions');
        return this.repository.readAdminWorkoutMetrics(tx, asOf);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 5_000,
        timeout: 5_000,
      },
    );
  }
}
