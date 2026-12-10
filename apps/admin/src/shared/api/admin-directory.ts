import { readCompatibleFetchRoute } from '@ovranto/api-client';

import { accountIdPattern } from './admin-account-id';
import { getAdminApiOrigin, readConfiguredApiOrigin } from './upstream.mjs';

const PAGE_LIMIT = 20;
const MAX_PAGE = 10_000;
const roles = ['ATHLETE', 'TRAINER', 'ADMIN'] as const;
type Role = (typeof roles)[number];

type AccountStatus = 'ACTIVE' | 'SUSPENDED';

export type DirectoryFilters = {
  page: number;
  search: string;
  role: Role | '';
  status?: AccountStatus;
  createdFrom?: string;
  createdTo?: string;
};
export type DirectoryRow = {
  id: string;
  email: string;
  role: Role;
  status: AccountStatus;
  createdAt: string;
};
type DirectoryMeta = {
  total: number;
  skip: number;
  take: number;
  totalPages: number;
};
export type DirectoryResult =
  | { kind: 'ready'; data: DirectoryRow[]; meta: DirectoryMeta }
  | { kind: 'forbidden' | 'unavailable' | 'unauthenticated' | 'invalid' };

type SearchParams = Record<string, string | string[] | undefined>;
const directoryFilterKeys = ['page', 'search', 'role', 'status', 'createdFrom', 'createdTo'];

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Only filters supported by the privileged API are accepted. */
export function parseDirectoryFilters(
  params: SearchParams,
): { kind: 'valid'; filters: DirectoryFilters } | { kind: 'invalid' } {
  if (Object.keys(params).some((key) => !directoryFilterKeys.includes(key))) {
    return { kind: 'invalid' };
  }
  const rawPage = params.page ?? '1';
  const rawSearch = params.search ?? '';
  const rawRole = params.role ?? '';
  const status = params.status ?? '';
  const createdFrom = params.createdFrom ?? '';
  const createdTo = params.createdTo ?? '';
  if (
    typeof rawPage !== 'string' ||
    typeof rawSearch !== 'string' ||
    typeof rawRole !== 'string' ||
    (status !== '' && status !== 'ACTIVE' && status !== 'SUSPENDED') ||
    typeof createdFrom !== 'string' ||
    typeof createdTo !== 'string' ||
    !/^[1-9][0-9]{0,4}$/.test(rawPage)
  ) {
    return { kind: 'invalid' };
  }

  const page = Number(rawPage);
  const search = rawSearch.trim();
  if (
    page > MAX_PAGE ||
    (search.length > 0 && (search.length < 2 || search.length > 100)) ||
    (rawRole !== '' && !roles.some((role) => role === rawRole)) ||
    (createdFrom !== '' && !isCalendarDate(createdFrom)) ||
    (createdTo !== '' && !isCalendarDate(createdTo)) ||
    (createdFrom !== '' && createdTo !== '' && createdFrom > createdTo)
  ) {
    return { kind: 'invalid' };
  }
  return {
    kind: 'valid',
    filters: {
      page,
      search,
      role: rawRole as Role | '',
      ...(status && { status }),
      ...(createdFrom && { createdFrom }),
      ...(createdTo && { createdTo }),
    },
  };
}

export function directoryFilterParams({
  search,
  role,
  status,
  createdFrom,
  createdTo,
}: DirectoryFilters) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (role) params.set('role', role);
  if (status) params.set('status', status);
  if (createdFrom) params.set('createdFrom', createdFrom);
  if (createdTo) params.set('createdTo', createdTo);
  return params;
}

function directoryNavigationHref(path: string, filters: DirectoryFilters, page: number) {
  const params = directoryFilterParams(filters);
  if (page !== 1) params.set('page', String(page));
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function directoryPageHref(filters: DirectoryFilters, page: number): string {
  return directoryNavigationHref('/users', filters, page);
}

export function directoryDetailHref(id: string, filters: DirectoryFilters): string {
  return directoryNavigationHref('/users/' + encodeURIComponent(id), filters, filters.page);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).length === keys.length && keys.every((key) => key in value);
}

/**
 * Whitelist the upstream shape so future API changes cannot leak extra PII
 * to HTML. A corrupt, incomplete or untrusted response fails closed.
 */
function parseDirectoryResponse(payload: unknown, filters: DirectoryFilters): DirectoryResult {
  if (!isPlainRecord(payload) || !hasExactKeys(payload, ['data', 'meta'])) {
    return { kind: 'unavailable' };
  }
  if (!Array.isArray(payload.data) || payload.data.length > PAGE_LIMIT) {
    return { kind: 'unavailable' };
  }
  const meta = payload.meta;
  if (!isPlainRecord(meta) || !hasExactKeys(meta, ['total', 'skip', 'take', 'totalPages'])) {
    return { kind: 'unavailable' };
  }
  const expectedSkip = (filters.page - 1) * PAGE_LIMIT;
  if (
    !Number.isSafeInteger(meta.total) ||
    (meta.total as number) < 0 ||
    meta.skip !== expectedSkip ||
    meta.take !== PAGE_LIMIT ||
    meta.totalPages !== Math.ceil((meta.total as number) / PAGE_LIMIT)
  ) {
    return { kind: 'unavailable' };
  }

  const data: DirectoryRow[] = [];
  for (const user of payload.data) {
    if (
      !isPlainRecord(user) ||
      !hasExactKeys(user, ['id', 'email', 'role', 'status', 'createdAt']) ||
      typeof user.id !== 'string' ||
      !accountIdPattern.test(user.id) ||
      typeof user.email !== 'string' ||
      !user.email.includes('@') ||
      user.email.length > 320 ||
      !roles.some((role) => role === user.role) ||
      (user.status !== 'ACTIVE' && user.status !== 'SUSPENDED') ||
      typeof user.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(user.createdAt))
    ) {
      return { kind: 'unavailable' };
    }
    data.push({
      id: user.id,
      email: user.email,
      role: user.role as Role,
      status: user.status,
      createdAt: user.createdAt,
    });
  }
  return {
    kind: 'ready',
    data,
    meta: {
      total: meta.total as number,
      skip: expectedSkip,
      take: PAGE_LIMIT,
      totalPages: meta.totalPages as number,
    },
  };
}

/** Only call AFTER readAdminSession succeeds on the Next.js server. */
export async function readAdminDirectory(
  cookieHeader: string,
  filters: DirectoryFilters,
  configured?: string,
  send: typeof fetch = fetch,
): Promise<DirectoryResult> {
  if (!cookieHeader) return { kind: 'unauthenticated' };
  try {
    const resolved = configured ?? readConfiguredApiOrigin();
    if (!resolved?.trim()) return { kind: 'unavailable' };
    const origin = getAdminApiOrigin(resolved);
    const query = new URLSearchParams({ page: String(filters.page), limit: String(PAGE_LIMIT) });
    for (const [name, value] of directoryFilterParams(filters)) query.set(name, value);
    if (filters.createdFrom) query.set('createdFrom', filters.createdFrom + 'T00:00:00.000Z');
    if (filters.createdTo) query.set('createdTo', filters.createdTo + 'T23:59:59.999Z');
    const legacyPath = '/admin/users';
    const versionedPath = '/v1' + legacyPath;
    const signal = AbortSignal.timeout(5000);
    const response = await readCompatibleFetchRoute(versionedPath, signal, (versioned) =>
      send(origin + (versioned ? versionedPath : legacyPath) + '?' + query.toString(), {
        headers: { cookie: cookieHeader, accept: 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal,
      }),
    );
    if (response.status === 401) return { kind: 'unauthenticated' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status !== 200) return { kind: 'unavailable' };

    return parseDirectoryResponse(await response.json(), filters);
  } catch {
    // No upstream URL, request details, cookie or body is ever rendered/logged.
    return { kind: 'unavailable' };
  }
}
