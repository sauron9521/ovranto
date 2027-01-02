import type { Request } from 'express';
import type { Prisma } from '#prisma/client';
import {
  parseAdminPermissionRequirement,
  type AdminPermission,
} from '#common/rbac/admin-permissions';
import type { PrismaService } from '#infra/database/index';
import { adminStepUpProofSchema, adminStepUpTargetSchema } from '../dto/auth.schemas.js';
import type { PersistedAdminCookieAuthService } from './persisted-admin-cookie-auth.service.js';
import type {
  AdminPrincipal,
  PersistedAdminStepUpService,
} from './persisted-admin-step-up.service.js';

/** Internal entry point for a sensitive command from the Admin browser. */
export class PersistedAdminBrowserStepUpService {
  constructor(
    private readonly database: Pick<PrismaService, '$transaction'>,
    private readonly browser: Pick<PersistedAdminCookieAuthService, 'resolvePostPrincipal'>,
    private readonly stepUp: Pick<PersistedAdminStepUpService, 'execute' | 'executeForTarget'>,
  ) {}

  async execute<T>(
    request: Pick<Request, 'headers' | 'method'>,
    required: readonly AdminPermission[],
    input: unknown,
    command: (tx: Prisma.TransactionClient, actor: AdminPrincipal) => Promise<T>,
  ): Promise<T | null> {
    const permissions = parseAdminPermissionRequirement(required);
    const proof = adminStepUpProofSchema.safeParse(input);
    if (!permissions || !proof.success) return null;

    // Release the lookup locks before password verification and the command's
    // owner lock. Step-up rechecks the same session and permissions under lock.
    const actor = await this.database.$transaction((tx) =>
      this.browser.resolvePostPrincipal(tx, request, permissions),
    );
    if (!actor) return null;

    return this.stepUp.execute(actor, permissions, proof.data, command);
  }

  /**
   * Dormant cross-account command admission. The owning adapter validates
   * the complete command and supplies its fixed permission requirement;
   * neither an actor nor permissions are accepted from request data.
   */
  async executeForTarget<T>(
    request: Pick<Request, 'headers' | 'method'>,
    required: readonly AdminPermission[],
    targetInput: unknown,
    input: unknown,
    command: (tx: Prisma.TransactionClient, actor: AdminPrincipal, targetId: string) => Promise<T>,
  ): Promise<T | null> {
    const permissions = parseAdminPermissionRequirement(required);
    const target = adminStepUpTargetSchema.safeParse(targetInput);
    const proof = adminStepUpProofSchema.safeParse(input);
    if (!permissions || !target.success || !proof.success) return null;

    // The trusted cookie/origin preflight must complete before either user
    // is locked for the command. Authority is rechecked under those locks.
    const actor = await this.database.$transaction((tx) =>
      this.browser.resolvePostPrincipal(tx, request, permissions),
    );
    if (!actor || target.data === actor.userId.toLowerCase()) return null;

    return this.stepUp.executeForTarget(actor, permissions, target.data, proof.data, command);
  }
}
