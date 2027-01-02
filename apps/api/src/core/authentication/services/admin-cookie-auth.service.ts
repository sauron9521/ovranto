import { createHash } from 'node:crypto';

import {
  AuthenticationEvents,
  AuthenticationStorage,
  MfaService,
  SessionService,
  type IssuedSession,
} from '@nestjs/authentication';
import { ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';

import type { AppConfigService } from '#common/config/app-config.types';
import { isAllowedAdminOrigin } from '#common/auth/admin-origin.guard';
import { ADMIN_SESSION_PURPOSE } from '#common/auth/admin-session-purpose.guard';

import { AdminAuthenticationEvents } from './admin-authentication-events.service.js';
import { AdminMfaChallengeService } from './admin-mfa-challenge.service.js';
import { AdminMfaSessionReader } from '../stores/admin-mfa-session-reader.js';
import { PrismaSessionStore } from '../stores/prisma-session.store.js';

import {
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_CLEAR_COOKIE,
  isAdminBrowserCrossOriginWrite,
  readAdminBrowserCookie,
  readExactAdminBrowserCookie,
} from '../policies/admin-browser-cookie.policy.js';

type BrowserRequest = Pick<Request, 'headers' | 'method'>;

/**
 * Separate cookie realm; the account and session *storage* remain shared.
 * SessionService handles token crypto, expiry and rotation; the Admin policy owns cookie transport.
 * Never read or clear __Host-sid here.
 */
@Injectable()
export class AdminCookieAuthService {
  readonly sessions: SessionService;
  private readonly origin: string;

  constructor(
    storage: AuthenticationStorage,
    private readonly mfa: MfaService,
    events: AuthenticationEvents,
    @Inject(ConfigService) config: AppConfigService,
    private readonly challengeService: AdminMfaChallengeService,
    private readonly mfaSessions: AdminMfaSessionReader,
    private readonly store: PrismaSessionStore,
    private readonly adminEvents: AdminAuthenticationEvents,
  ) {
    this.origin = new URL(config.get('ADMIN_APP_URL') ?? config.getOrThrow('APP_URL')).origin;
    this.sessions = new SessionService(
      storage,
      {
        session: {
          cookieName: ADMIN_SESSION_COOKIE_NAME,
          absoluteTtl: '8h',
          idleTtl: '15m',
          trustedOrigins: [this.origin],
        },
      },
      events,
    );
  }

  async signIn(
    userId: string,
    request: BrowserRequest,
    response: Response,
  ): Promise<IssuedSession> {
    if (isAdminBrowserCrossOriginWrite(request, this.origin)) {
      throw new ForbiddenException('Cross-origin sign-in refused');
    }
    const prior = readAdminBrowserCookie(request, this.origin);
    const priorSession = await this.sessions.validate(prior);
    const replacing = priorSession?.metadata?.purpose === ADMIN_SESSION_PURPOSE ? prior : undefined;
    const mfa = (await this.mfa.isEnrolled(userId)) ? 'pending' : undefined;
    const issued = await this.sessions.create(userId, {
      mfa,
      metadata: { purpose: ADMIN_SESSION_PURPOSE },
      replacing,
    });
    response.append('Set-Cookie', issued.cookie);
    this.adminEvents.publish({
      type: 'sign-in',
      userId,
      sessionId: issued.session.id,
      method: 'password',
      ...(mfa ? { mfa } : {}),
      metadata: { purpose: ADMIN_SESSION_PURPOSE },
    });
    return issued;
  }

  private assertMfaBrowserOrigin(request: BrowserRequest): void {
    if (
      request.method !== 'POST' ||
      request.headers.origin !== this.origin ||
      !isAllowedAdminOrigin(request.headers, this.origin) ||
      isAdminBrowserCrossOriginWrite(request, this.origin)
    ) {
      throw new ForbiddenException('Administrative MFA request origin not trusted');
    }
  }

  /** Confirmed factors never fall back to password-only issuance. */
  async signInWithPassword(
    userId: string,
    password: string,
    request: BrowserRequest,
    response: Response,
  ): Promise<IssuedSession> {
    if (!(await this.challengeService.hasConfirmedFactor(userId))) {
      // The global store independently checks the factor under the owner lock.
      return this.signIn(userId, request, response);
    }
    this.assertMfaBrowserOrigin(request);
    const prior = readExactAdminBrowserCookie(request);
    const replacingId = prior ? createHash('sha256').update(prior).digest('base64url') : undefined;
    const issued = await this.challengeService.begin(userId, password, replacingId);
    if (!issued) throw new UnauthorizedException('Invalid credentials');
    response.append('Set-Cookie', issued.cookie);
    this.adminEvents.publish({
      type: 'sign-in',
      userId,
      sessionId: issued.session.id,
      method: 'password',
      mfa: 'pending',
      metadata: { purpose: ADMIN_SESSION_PURPOSE },
    });
    return issued;
  }

  /** Public TOTP only; recovery remains an internal ceremony. */
  async completeTotp(
    code: string,
    request: BrowserRequest,
    response: Pick<Response, 'append'>,
  ): Promise<{ mfaRequired: boolean } | null> {
    this.assertMfaBrowserOrigin(request);
    const token = readExactAdminBrowserCookie(request);
    if (!token || typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) return null;
    const rotated = await this.challengeService.complete(token, { code });
    if (!rotated) return null;
    response.append('Set-Cookie', rotated.cookie);
    return { mfaRequired: false };
  }

  /** Read only the Admin cookie; the global password-only fence stays intact. */
  async validateAdminSession(request: BrowserRequest) {
    const token = readAdminBrowserCookie(request, this.origin);
    if (!token) return null;
    const legacy = await this.sessions.validate(token);
    if (
      legacy?.metadata?.purpose === ADMIN_SESSION_PURPOSE &&
      legacy.metadata.adminMfaFlow === undefined &&
      legacy.mfa === undefined
    ) {
      return legacy;
    }
    // Only the scoped reader can return a trusted MFA session.
    return this.mfaSessions.read(createHash('sha256').update(token).digest('base64url'));
  }

  /** Internal challenge adapter; recovery is not exposed by the public TOTP route. */
  async completeMfa(
    request: BrowserRequest,
    response: Response,
    challenge: { code?: string; recoveryCode?: string },
  ): Promise<IssuedSession | null> {
    // A future public challenge route must not be the only CSRF boundary.
    // Reject ambiguous proof before reading a cookie or spending a recovery code.
    if (
      request.method !== 'POST' ||
      !isAllowedAdminOrigin(request.headers, this.origin) ||
      isAdminBrowserCrossOriginWrite(request, this.origin)
    ) {
      throw new ForbiddenException('Administrative MFA request origin not trusted');
    }
    const { code, recoveryCode } = challenge;
    if (
      (code === undefined) === (recoveryCode === undefined) ||
      (code !== undefined && (typeof code !== 'string' || !/^\d{6}$/.test(code))) ||
      (recoveryCode !== undefined &&
        (typeof recoveryCode !== 'string' ||
          !/^[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}$/.test(recoveryCode)))
    ) {
      return null;
    }
    const token = readAdminBrowserCookie(request, this.origin);
    if (!token) return null;
    const rotated = await this.challengeService.complete(token, challenge);
    if (rotated) response.append('Set-Cookie', rotated.cookie);
    return rotated;
  }

  /** Remove an exact Admin session after the caller has resolved its owner. */
  discardAdminSession(id: string, userId: string): Promise<boolean> {
    return this.store.discardAdminSession(id, userId);
  }

  /** Clear and revoke only the Admin cookie, including pending MFA. */
  async signOut(request: BrowserRequest, response: Response): Promise<boolean> {
    const token = readAdminBrowserCookie(request, this.origin);
    if (!token) return false;
    const id = createHash('sha256').update(token).digest('base64url');
    response.append('Set-Cookie', ADMIN_SESSION_CLEAR_COOKIE);
    // An expired or invalidated MFA session may still be safely discarded.
    if (await this.mfaSessions.discard(id)) return true;
    const record = await this.sessions.validate(token);
    if (record?.metadata?.purpose !== ADMIN_SESSION_PURPOSE) return false;
    // A concurrent rotation or revocation may have removed this exact token.
    // The cookie is already cleared; do not report a sign-out we did not win.
    if (!(await this.discardAdminSession(id, record.userId))) return false;
    this.adminEvents.publish({ type: 'sign-out', userId: record.userId, sessionId: record.id });
    return true;
  }
}
