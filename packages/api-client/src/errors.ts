import { defaultPathSerializer } from 'openapi-fetch';

/**
 * Platform-neutral HTTP policy. Callers localize these stable categories;
 * untrusted server response bodies must not be displayed directly to users.
 */
export type ApiFailureKind =
  | 'network'
  | 'unauthenticated'
  | 'forbidden'
  | 'not-found'
  | 'conflict'
  | 'validation'
  | 'throttled'
  | 'server'
  | 'unknown';

export function classifyHttpFailure(status: number | null): ApiFailureKind {
  if (status === null) return 'network';
  if (!Number.isInteger(status) || status < 100 || status > 599) return 'unknown';
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-found';
  if (status === 409) return 'conflict';
  if (status === 400 || status === 422) return 'validation';
  if (status === 429) return 'throttled';
  if (status >= 500 && status < 600) return 'server';
  return 'unknown';
}

/**
 * Retry-After may be a number of seconds or an HTTP-date.
 * Bound durations to one day so malformed/untrusted headers cannot block UI forever.
 * Invalid and negative values are ignored. This does not automatically retry requests.
 */
export function parseRetryAfterSeconds(header: string | null, nowMs = Date.now()): number | null {
  if (!header || header.length > 128 || !Number.isFinite(nowMs)) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isSafeInteger(seconds) ? Math.min(seconds, 86_400) : null;
  }
  // Date.parse accepts ambiguous values such as '1' or ISO timestamps that are not
  // HTTP-date field values. Accept only the IMF-fixdate form emitted by HTTP servers.
  if (
    !/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(
      trimmed,
    )
  ) {
    return null;
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs) || new Date(dateMs).toUTCString() !== trimmed || dateMs <= nowMs)
    return null;
  return Math.min(Math.ceil((dateMs - nowMs) / 1000), 86_400);
}

type RouteResult = { response: { status: number }; error?: unknown };

function errorMessage(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'message' in error
    ? error.message
    : undefined;
}

function readRouteError(response: Response): Promise<unknown> {
  return response
    .clone()
    .json()
    .catch(() => undefined);
}

/** Retry a read only when the older API explicitly reports the versioned URI missing. */
export async function readCompatibleApiRoute<T extends RouteResult>(
  path: string,
  signal: AbortSignal | undefined,
  read: (versioned: boolean) => Promise<T>,
): Promise<T> {
  signal?.throwIfAborted();
  const result = await read(true);
  signal?.throwIfAborted();

  const message = errorMessage(result.error);
  const missingRoute = 'Cannot GET ' + path;
  if (
    result.response.status === 404 &&
    typeof message === 'string' &&
    (message === missingRoute || message.startsWith(missingRoute + '?'))
  ) {
    const legacy = await read(false);
    signal?.throwIfAborted();
    return legacy;
  }
  return result;
}

/** Apply the same compatibility policy when a caller owns its fetch transport. */
export async function readCompatibleFetchRoute(
  path: string,
  signal: AbortSignal | undefined,
  read: (versioned: boolean) => Promise<Response>,
): Promise<Response> {
  const { response } = await readCompatibleApiRoute(path, signal, async (versioned) => {
    const response = await read(versioned);
    const error: unknown =
      versioned && response.status === 404 ? await readRouteError(response) : undefined;
    return { response, error };
  });
  return response;
}

type ApiPath = `/${string}`;
type CompatiblePath<P extends ApiPath> = P | `/v1${P}`;
type WriteMethod = 'PATCH' | 'POST' | 'DELETE';
type WriteRoute<P extends ApiPath> = P | { template: P; pathParams: Record<string, string> };

/** Send one legacy write only when the router explicitly rejected the versioned request.
 * A scoped caller can decline fallback when its operation is obsolete.
 */
export async function writeCompatibleApiRoute<P extends ApiPath, T extends RouteResult>(
  method: WriteMethod,
  route: WriteRoute<P>,
  write: (path: CompatiblePath<P>) => Promise<T>,
  canFallback?: () => boolean,
): Promise<T> {
  const path = typeof route === 'string' ? route : route.template;
  const versionedPath = `/v1${path}` as const;
  const result = await write(versionedPath);
  if (result.response.status !== 404) return result;

  const requestedPath =
    typeof route === 'string'
      ? versionedPath
      : defaultPathSerializer(versionedPath, route.pathParams);
  if (
    !requestedPath.includes('{') &&
    errorMessage(result.error) === `Cannot ${method} ${requestedPath}` &&
    (canFallback?.() ?? true)
  ) {
    return write(path);
  }
  return result;
}

type AuthPath = `/auth/${string}`;

export function postCompatibleApiRoute<P extends AuthPath, T extends RouteResult>(
  path: P,
  post: (path: CompatiblePath<P>) => Promise<T>,
  canFallback?: () => boolean,
): Promise<T> {
  return writeCompatibleApiRoute('POST', path, post, canFallback);
}

/** Apply the same rule for a caller with its own fetch transport. */
export async function writeCompatibleFetchRoute<P extends ApiPath>(
  method: WriteMethod,
  path: P,
  write: (path: CompatiblePath<P>) => Promise<Response>,
): Promise<Response> {
  const { response } = await writeCompatibleApiRoute(method, path, async (uri) => {
    const response = await write(uri);
    const error =
      uri !== path && response.status === 404 ? await readRouteError(response) : undefined;
    return { response, error };
  });
  return response;
}

export function postCompatibleFetchRoute<P extends AuthPath>(
  path: P,
  post: (path: CompatiblePath<P>) => Promise<Response>,
): Promise<Response> {
  return writeCompatibleFetchRoute('POST', path, post);
}
