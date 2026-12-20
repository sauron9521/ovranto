import { createHash } from 'node:crypto';
import type { Request } from 'express';
import type { AppConfigService } from '#common/config/app-config.types';
import { getSessionTrustedOrigins } from '#common/config/http.config';
import { ADMIN_SESSION_COOKIE_NAME } from '../policies/admin-browser-cookie.policy.js';
import { findDeletionSessionOwner } from '../stores/deletion-session-authority.js';
import type { DeletionPrincipal } from './deletion-intake-proof.service.js';

function ordinarySessionKey(header: string | undefined): string | null {
  if (typeof header !== 'string') return null;
  let key: string | null = null;
  for (const part of header.split(';')) {
    const entry = part.replace(/^[ \t]+|[ \t]+$/g, '');
    const separator = entry.indexOf('=');
    const name = (separator < 0 ? entry : entry.slice(0, separator)).trim();
    if (name === ADMIN_SESSION_COOKIE_NAME) return null;
    if (name !== '__Host-sid') continue;
    if (key !== null || !entry.startsWith('__Host-sid=')) return null;
    const token = entry.slice(separator + 1);
    if (
      !/^[A-Za-z0-9_-]{43}$/.test(token) ||
      Buffer.from(token, 'base64url').toString('base64url') !== token
    )
      return null;
    key = createHash('sha256').update(token).digest('base64url');
  }
  return key;
}

/**
 * Unregistered Web candidate. Bind the account for throttling and fresh proof
 * only. The proof service must still revalidate the session under both locks.
 */
export async function bindDeletionCookie(
  request: Pick<Request, 'method' | 'headers'>,
  config: AppConfigService,
  db: Parameters<typeof findDeletionSessionOwner>[0],
): Promise<DeletionPrincipal | null> {
  const { authorization, origin, cookie } = request.headers;
  if (request.method !== 'POST' || authorization !== undefined || typeof origin !== 'string')
    return null;

  const admin = config.get('ADMIN_APP_URL');
  const allowed = getSessionTrustedOrigins(
    config.getOrThrow('APP_URL'),
    undefined,
    config.get('TRAINER_APP_URL'),
  );
  if (!allowed.includes(origin) || (admin && new URL(admin).origin === origin)) return null;

  const credentialId = ordinarySessionKey(cookie);
  if (!credentialId) return null;
  const userId = await findDeletionSessionOwner(db, credentialId);
  if (!userId) return null;
  return { userId, credentialId, realm: 'ordinary', purpose: 'deletion-intake' };
}
