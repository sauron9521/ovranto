import { readCompatibleFetchRoute } from '@ovranto/api-client';

import { accountIdPattern } from './admin-account-id';
import { getAdminApiOrigin, readConfiguredApiOrigin } from './upstream.mjs';
import type { DirectoryRow } from './admin-directory';

type AdminUserDetail = DirectoryRow & {
  emailVerified: boolean;
  updatedAt: string;
};

export type AdminUserDetailResult =
  | { kind: 'ready'; user: AdminUserDetail }
  | { kind: 'unauthenticated' | 'forbidden' | 'not-found' | 'unavailable' | 'invalid' };

export { accountIdPattern } from './admin-account-id';

const expectedKeys = ['id', 'email', 'role', 'status', 'createdAt', 'emailVerified', 'updatedAt'];

function parseDetail(raw: unknown, id: string): AdminUserDetail | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (
    Object.keys(value).length !== expectedKeys.length ||
    !expectedKeys.every((key) => Object.hasOwn(value, key)) ||
    value.id !== id ||
    typeof value.email !== 'string' ||
    value.email.length > 320 ||
    !value.email.includes('@') ||
    (value.role !== 'ATHLETE' && value.role !== 'TRAINER' && value.role !== 'ADMIN') ||
    (value.status !== 'ACTIVE' && value.status !== 'SUSPENDED') ||
    typeof value.emailVerified !== 'boolean' ||
    typeof value.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    typeof value.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.updatedAt))
  ) {
    return null;
  }
  return {
    id,
    email: value.email,
    role: value.role,
    status: value.status as 'ACTIVE' | 'SUSPENDED',
    emailVerified: value.emailVerified,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

/** Server-only read; caller must verify Admin session first. API checks Super Admin again. */
export async function readAdminUserDetail(
  cookieHeader: string,
  id: string,
  configured?: string,
  send: typeof fetch = fetch,
): Promise<AdminUserDetailResult> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  if (!accountIdPattern.test(id)) return { kind: 'invalid' };
  try {
    const resolved = configured ?? readConfiguredApiOrigin();
    if (!resolved?.trim()) return { kind: 'unavailable' };
    const origin = getAdminApiOrigin(resolved);
    const legacyPath = '/admin/users/' + id;
    const versionedPath = '/v1' + legacyPath;
    const signal = AbortSignal.timeout(5000);
    const response = await readCompatibleFetchRoute(versionedPath, signal, (versioned) =>
      send(origin + (versioned ? versionedPath : legacyPath), {
        headers: { cookie: cookieHeader, accept: 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal,
      }),
    );
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status === 404) return { kind: 'not-found' };
    if (response.status !== 200) return { kind: 'unavailable' };

    const user = parseDetail(await response.json(), id);
    return user ? { kind: 'ready', user } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
