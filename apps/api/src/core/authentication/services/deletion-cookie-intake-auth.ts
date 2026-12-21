import { PasswordHasher } from '@nestjs/authentication';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '#prisma/client';
import type { Request } from 'express';
import type { AppConfigService } from '#common/config/app-config.types';
import { DistributedThrottlerStorage } from '#common/rate-limit/distributed-throttler.storage';
import { PrismaService } from '#infra/database/index';
import { bindDeletionCookie } from './deletion-cookie-binding.js';
import {
  DeletionIntakeProofService,
  type DeletionIntakeProof,
  type DeletionPrincipal,
} from './deletion-intake-proof.service.js';
import { PrismaMfaStore } from '../stores/prisma-mfa.store.js';

/** Auth-owned adapter for the opt-in deletion intake composition. */
@Injectable()
export class DeletionCookieIntakeAuth implements DeletionIntakeProof<Prisma.TransactionClient> {
  private readonly proof: DeletionIntakeProofService;

  constructor(
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly db: PrismaService,
    passwords: PasswordHasher,
    factors: PrismaMfaStore,
    throttle: DistributedThrottlerStorage,
  ) {
    this.proof = new DeletionIntakeProofService(config, db, passwords, factors, throttle);
  }

  bind(request: Pick<Request, 'method' | 'headers'>) {
    return bindDeletionCookie(request, this.config, this.db);
  }

  execute<T>(
    principal: DeletionPrincipal,
    confirmation: Readonly<{ password: string; totpCode: string }>,
    record: (tx: Prisma.TransactionClient, userId: string) => Promise<T>,
  ): Promise<T | null> {
    return this.proof.execute(principal, confirmation, record);
  }
}
