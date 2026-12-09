import { getAdminApiOrigin, readConfiguredApiOrigin } from './upstream.mjs';

export type AdminHealth = 'healthy' | 'degraded' | 'unknown';

/**
 * Readiness is public and deliberately unauthenticated, but the dashboard
 * calls this only after server-side ADMIN session verification.
 * This is one uncached point-in-time signal, not metrics or uptime evidence.
 */
export async function readAdminHealth(
  configured?: string,
  send: typeof fetch = fetch,
): Promise<AdminHealth> {
  try {
    const resolved = configured ?? readConfiguredApiOrigin();
    if (!resolved?.trim()) return 'unknown';
    const origin = getAdminApiOrigin(resolved);
    const response = await send(origin + '/health/ready', {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });

    if (response.status === 503) return 'degraded';
    if (response.status !== 200) return 'unknown';

    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return 'unknown';
    return (body as Record<string, unknown>).status === 'ok' ? 'healthy' : 'unknown';
  } catch {
    // Never reveal the private API origin, error response, or network details.
    return 'unknown';
  }
}
