export const ADMIN_SESSION_COOKIE_NAME = '__Host-admin-sid';
export const ADMIN_SESSION_CLEAR_COOKIE =
  '__Host-admin-sid=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax';

type BrowserRequest = {
  headers: Record<string, string | string[] | undefined>;
  method?: string;
};
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function header(headers: BrowserRequest['headers'], name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value.join(', ') : value;
}

function matchesRequestHost(origin: string, host: string): boolean {
  try {
    const url = new URL(origin);
    if (!url.host) return false;
    const authority = host.toLowerCase();
    if (url.host === authority) return true;
    const defaultPort =
      url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : undefined;
    return !url.port && defaultPort !== undefined && authority === `${url.hostname}:${defaultPort}`;
  } catch {
    return false;
  }
}

/**
 * Preserve the legacy session transport CSRF decision independently of the
 * package's private API. AdminOriginGuard remains the narrower route boundary.
 * Treat an upgrade as a write, even when the method is GET.
 */
export function isAdminBrowserCrossOriginWrite(
  request: BrowserRequest,
  trustedOrigin: string,
): boolean {
  if (
    request.method !== undefined &&
    safeMethods.has(request.method) &&
    header(request.headers, 'upgrade')?.toLowerCase() !== 'websocket'
  ) {
    return false;
  }
  const origin = header(request.headers, 'origin');
  const site = header(request.headers, 'sec-fetch-site');
  if (site !== undefined) {
    return site !== 'same-origin' && site !== 'none' && origin !== trustedOrigin;
  }
  if (origin === undefined || origin === trustedOrigin) return false;
  const host = header(request.headers, ':authority') ?? header(request.headers, 'host');
  return host === undefined || !matchesRequestHost(origin, host);
}

// Cookie whitespace is ASCII space/tab only; Unicode lookalike prefixes
// must never be interpreted as the protected __Host- cookie.
const trimCookieWhitespace = (value: string) => value.replace(/^[ \t]+|[ \t]+$/g, '');

/** Read only the legacy Admin cookie, with the existing first-value semantics. */
export function readAdminBrowserCookie(
  request: BrowserRequest,
  trustedOrigin: string,
): string | undefined {
  if (isAdminBrowserCrossOriginWrite(request, trustedOrigin)) return undefined;
  const raw = request.headers.cookie;
  const cookie = Array.isArray(raw) ? raw[0] : raw;
  if (!cookie) return undefined;

  for (const entry of cookie.split(';')) {
    const separator = entry.indexOf('=');
    if (
      separator < 0 ||
      trimCookieWhitespace(entry.slice(0, separator)) !== ADMIN_SESSION_COOKIE_NAME
    ) {
      continue;
    }
    let token = trimCookieWhitespace(entry.slice(separator + 1));
    if (token.startsWith('"') && token.endsWith('"') && token.length >= 2) {
      token = token.slice(1, -1);
    }
    try {
      token = decodeURIComponent(token);
    } catch {
      return undefined;
    }
    return tokenPattern.test(token) ? token : undefined;
  }
  return undefined;
}

/** MFA transport accepts exactly one canonical, unencoded Admin cookie. */
export function readExactAdminBrowserCookie(request: BrowserRequest): string | undefined {
  const raw = request.headers.cookie;
  if (typeof raw !== 'string') return undefined;
  const entries = raw
    .split(';')
    .map(trimCookieWhitespace)
    .filter(
      (entry) => trimCookieWhitespace(entry.split('=', 1)[0] ?? '') === ADMIN_SESSION_COOKIE_NAME,
    );
  if (entries.length !== 1) return undefined;
  const token = entries[0]?.slice(ADMIN_SESSION_COOKIE_NAME.length + 1);
  return entries[0]?.startsWith(ADMIN_SESSION_COOKIE_NAME + '=') &&
    token &&
    tokenPattern.test(token)
    ? token
    : undefined;
}
