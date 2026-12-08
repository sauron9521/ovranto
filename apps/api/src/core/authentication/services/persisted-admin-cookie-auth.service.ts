import { createHash } from 'node:crypto';
import type { SessionRecord } from '@nestjs/authentication';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Prisma } from '#prisma/client';
import {
  ADMIN_MFA_PENDING_TTL_MS,
  ADMIN_SESSION_ABSOLUTE_TTL_MS,
  isAdminSessionExpired,
} from '#common/auth/admin-session-lifetime.policy';
import { isAllowedAdminOrigin } from '#common/auth/admin-origin.guard';
import type { AppConfigService } from '#common/config/app-config.types';
import type { AdminPermission } from '#common/rbac/admin-permissions';
import type { UsersAuthFacade } from '#core/accounts/public-api';
import type { SignInInput } from '../dto/auth.schemas.js';
import {
  persistedAdminPendingMetadata,
  PERSISTED_ADMIN_MFA_FLOW,
} from '../policies/persisted-admin-session.policy.js';
import type { PersistedAdminMfaChallengeService } from './persisted-admin-mfa-challenge.service.js';
import type { PersistedAdminSessionAuthorityService } from './persisted-admin-session-authority.service.js';
import type { PrismaSessionStore } from '../stores/prisma-session.store.js';

const cookieName = '__Host-admin-sid';
const cookieAttributes = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const expiredCookie = `${cookieName}=; Max-Age=0; ${cookieAttributes}`;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
type BrowserRequest = Pick<Request, 'headers' | 'method'>;
type CookieResponse = Pick<Response, 'append'>;
type IssuedProof = { token: string; session: SessionRecord };

function isCanonicalToken(token: string): boolean {
  return (
    tokenPattern.test(token) && Buffer.from(token, 'base64url').toString('base64url') === token
  );
}

function sessionIdFromToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

/** Read one exact dedicated cookie, rejecting duplicate or malformed values. */
export function readPersistedAdminCookie(request: BrowserRequest): string | null {
  const header = request.headers.cookie;
  if (typeof header !== 'string') return null;
  let token: string | null = null;
  for (const entry of header.split(';')) {
    const separator = entry.indexOf('=');
    const name = (separator < 0 ? entry : entry.slice(0, separator)).trim();
    if (name !== cookieName) continue;
    if (token !== null || separator < 0) return null;
    const value = entry.slice(separator + 1).trim();
    if (!isCanonicalToken(value)) return null;
    token = value;
  }
  return token;
}

function proofCookie(proof: IssuedProof, state: 'pending' | 'verified'): string {
  const { token, session } = proof;
  const now = Date.now();
  const metadata = session.metadata;
  const created = session.createdAt.getTime();
  const touched = session.lastActiveAt.getTime();
  if (
    !isCanonicalToken(token) ||
    session.id !== sessionIdFromToken(token) ||
    session.mfa !== state ||
    metadata?.purpose !== 'admin' ||
    metadata.adminMfaFlow !== PERSISTED_ADMIN_MFA_FLOW ||
    typeof metadata.adminMembershipEpoch !== 'string' ||
    !session.userId ||
    !Number.isFinite(created) ||
    !Number.isFinite(touched) ||
    created > touched ||
    touched > now ||
    metadata.adminRecoveryFence !== undefined ||
    metadata.adminMfaMethod !== (state === 'verified' ? 'totp' : undefined) ||
    isAdminSessionExpired(session, now)
  ) {
    throw new Error('Invalid persisted Admin cookie issuance');
  }
  // Reuse the persisted policy's canonical epoch validation for both proof states.
  persistedAdminPendingMetadata(metadata.adminMembershipEpoch);
  const ttl = state === 'pending' ? ADMIN_MFA_PENDING_TTL_MS : ADMIN_SESSION_ABSOLUTE_TTL_MS;
  const deadline = Math.min(session.expiresAt.getTime(), session.createdAt.getTime() + ttl);
  const seconds = Math.floor((deadline - now) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error('Expired persisted Admin cookie issuance');
  }
  return `${cookieName}=${token}; Max-Age=${seconds}; ${cookieAttributes}`;
}

/**
 * Dormant browser boundary. Never register alongside legacy HTTP issuance.
 * The HTTP adapter must retain the Admin sign-in quota.
 */
export class PersistedAdminCookieAuthService {
  private readonly origin: string;

  constructor(
    config: AppConfigService,
    private readonly challenges: PersistedAdminMfaChallengeService,
    private readonly authority: PersistedAdminSessionAuthorityService,
    private readonly sessions: Pick<PrismaSessionStore, 'discardPersistedAdminSession'>,
    private readonly accounts: Pick<UsersAuthFacade, 'findCredentials'>,
  ) {
    const url = new URL(config.get('ADMIN_APP_URL') ?? config.getOrThrow('APP_URL'));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error('Invalid Admin origin');
    }
    this.origin = url.origin;
  }

  /** The caller must finish the protected read inside this transaction. */
  async resolveReadPrincipal(
    tx: Prisma.TransactionClient,
    request: BrowserRequest,
    required: readonly AdminPermission[],
    lockMode?: 'skip-locked',
  ) {
    if (
      (request.method !== 'GET' && request.method !== 'HEAD') ||
      !isAllowedAdminOrigin(request.headers, this.origin)
    ) {
      return null;
    }

    const token = readPersistedAdminCookie(request);
    if (!token) return null;
    return this.authority.resolve(tx, sessionIdFromToken(token), required, lockMode);
  }

  private assertTrustedWrite(request: BrowserRequest): void {
    // Unlike read-only SSR, browser credential writes require explicit Origin.
    // A future proxy integration must preserve the verified browser Origin.
    if (
      request.method !== 'POST' ||
      request.headers.origin !== this.origin ||
      !isAllowedAdminOrigin(request.headers, this.origin)
    ) {
      throw new ForbiddenException('Administrative request origin not trusted');
    }
  }

  /**
   * Resolve a browser POST operator. Use this transaction for the command or
   * recheck authority under the command's locks. Commands that modify the
   * operator session need a write lock from the outset.
   */
  async resolvePostPrincipal(
    tx: Prisma.TransactionClient,
    request: BrowserRequest,
    required: readonly AdminPermission[],
  ) {
    this.assertTrustedWrite(request);
    const token = readPersistedAdminCookie(request);
    if (!token) return null;
    return this.authority.resolve(tx, sessionIdFromToken(token), required);
  }

  async signIn(body: SignInInput, request: BrowserRequest, response: CookieResponse) {
    this.assertTrustedWrite(request);
    const account = await this.accounts.findCredentials(body.email);
    const issued = await this.challenges.begin(account?.id, body.password);
    if (!issued) throw new UnauthorizedException('Invalid credentials');
    response.append('Set-Cookie', proofCookie(issued, 'pending'));
    return { mfaRequired: true };
  }

  async complete(code: string, request: BrowserRequest, response: CookieResponse) {
    this.assertTrustedWrite(request);
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
    const token = readPersistedAdminCookie(request);
    if (!token) return null;
    const rotated = await this.challenges.complete(token, code);
    if (!rotated) return null;
    if (rotated.token === token) throw new Error('Persisted Admin cookie was not rotated');
    response.append('Set-Cookie', proofCookie(rotated, 'verified'));
    return { mfaRequired: false };
  }

  async signOut(request: BrowserRequest, response: CookieResponse): Promise<void> {
    this.assertTrustedWrite(request);
    const token = readPersistedAdminCookie(request);
    if (token) {
      await this.sessions.discardPersistedAdminSession(sessionIdFromToken(token));
    }
    response.append('Set-Cookie', expiredCookie);
  }

  async revokeAll(request: BrowserRequest, response: CookieResponse): Promise<boolean> {
    this.assertTrustedWrite(request);
    const token = readPersistedAdminCookie(request);
    if (!token || !(await this.authority.revokeAll(sessionIdFromToken(token)))) return false;

    response.append('Set-Cookie', expiredCookie);
    return true;
  }

  /** Explicit activity command. The caller owns the dedicated transaction. */
  async recordActivity(tx: Prisma.TransactionClient, request: BrowserRequest): Promise<boolean> {
    this.assertTrustedWrite(request);
    const token = readPersistedAdminCookie(request);
    return token !== null && this.authority.recordActivity(tx, sessionIdFromToken(token));
  }
}
