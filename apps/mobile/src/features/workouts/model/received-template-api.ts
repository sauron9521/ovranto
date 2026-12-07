import type { QueryClient } from '@tanstack/react-query';
import { focusManager, onlineManager } from '@tanstack/react-query';
import type { createMobileApi } from '@/shared/api/client';
import { accountQueryKeys } from '@/shared/api/query-client';
import { mobileReadError, MobileSessionExpiredError } from '@/shared/api/api-error-policy';
import {
  parseReceivedShares,
  parseReceivedTemplate,
  uuid,
  revision,
} from '../lib/received-template';

type Connection = {
  getScopedApi: (current: () => boolean) => ReturnType<typeof createMobileApi> | null;
  signOut: () => Promise<void>;
};
export function captureTemplateScope(client: QueryClient, ownerId: string, connection: Connection) {
  const key = accountQueryKeys.me(ownerId),
    epoch = client.getQueryCache().find({ queryKey: key, exact: true });
  const isCurrent = () =>
    !!epoch &&
    !!client.getQueryData(key) &&
    client.getQueryCache().find({ queryKey: key, exact: true }) === epoch &&
    focusManager.isFocused();
  return { ownerId, epoch, isCurrent, ...connection };
}
export type TemplateScope = ReturnType<typeof captureTemplateScope>;
function stale(): never {
  const error = new Error('Template session changed');
  error.name = 'AbortError';
  throw error;
}
export function assertCurrent(scope: TemplateScope, signal?: AbortSignal) {
  if (!scope.isCurrent() || signal?.aborted) stale();
}
export function scopedApi(scope: TemplateScope, signal?: AbortSignal) {
  assertCurrent(scope, signal);
  if (!onlineManager.isOnline()) throw new Error('Offline');
  const api = scope.getScopedApi(
    () => scope.isCurrent() && !signal?.aborted && onlineManager.isOnline(),
  );
  if (!api) stale();
  return api;
}
export async function verifyRead(scope: TemplateScope, status: number, signal: AbortSignal) {
  assertCurrent(scope, signal);
  if (status === 401) {
    await scope.signOut();
    throw new MobileSessionExpiredError();
  }
  if (status !== 200) throw mobileReadError(status, 'Template read failed');
}
export async function readReceivedShares(scope: TemplateScope, page: number, signal: AbortSignal) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new Error('Invalid page');
  const response = await scopedApi(scope, signal).GET('/v1/template-shares', {
    params: { query: { direction: 'received', page, limit: 20 } },
    signal,
  });
  await verifyRead(scope, response.response.status, signal);
  assertCurrent(scope, signal);
  const result = parseReceivedShares(response.data, scope.ownerId, page);
  if (!result) throw new Error('Invalid share page');
  return result;
}
export async function readReceivedTemplate(scope: TemplateScope, id: string, signal: AbortSignal) {
  if (!uuid.safeParse(id).success) throw mobileReadError(404, 'Invalid share');
  const response = await scopedApi(scope, signal).GET('/v1/template-shares/{id}/content', {
    params: { path: { id } },
    signal,
  });
  await verifyRead(scope, response.response.status, signal);
  assertCurrent(scope, signal);
  const result = parseReceivedTemplate(response.data, id);
  if (!result) throw new Error('Invalid prescription');
  return result;
}
export type ApplyResult =
  | { kind: 'saved'; id: string }
  | {
      kind:
        | 'offline'
        | 'invalid'
        | 'conflict'
        | 'unauthenticated'
        | 'forbidden'
        | 'not_found'
        | 'rate_limited'
        | 'uncertain'
        | 'session_changed'
        | 'capacity';
    };
// Process-local pending intent keys, never persisted with private prescription data.
// Bound the map without evicting unresolved requests (which could duplicate a write).
export function createTemplateAttempts() {
  const pending = new Map<string, string>(),
    inFlight = new Set<string>();
  return {
    async apply(
      scope: TemplateScope,
      shareId: string,
      expectedRevision: string,
      makeKey: () => string,
      source: 'received' | 'own' = 'received',
    ): Promise<ApplyResult> {
      if (!scope.isCurrent()) return { kind: 'session_changed' };
      if (!onlineManager.isOnline()) return { kind: 'offline' };
      if (
        ![scope.ownerId, shareId].every((id) => uuid.safeParse(id).success) ||
        !revision.safeParse(expectedRevision).success
      )
        return { kind: 'invalid' };
      const intent = JSON.stringify([scope.ownerId, source, shareId, expectedRevision]);
      if (inFlight.has(intent)) return { kind: 'uncertain' };
      let key = pending.get(intent);
      if (!key) {
        if (pending.size >= 100) return { kind: 'capacity' };
        try {
          key = makeKey();
        } catch {
          return { kind: 'invalid' };
        }
        if (!uuid.safeParse(key).success) return { kind: 'invalid' };
        pending.set(intent, key);
      }
      inFlight.add(intent);
      try {
        const api = scopedApi(scope);
        const params = { header: { 'Idempotency-Key': key } };
        const response =
          source === 'own'
            ? await api.POST('/v1/workouts/from-template', {
                body: { templateId: shareId, expectedRevision },
                params,
              })
            : await api.POST('/v1/workouts/from-shared-template', {
                body: { shareId, expectedRevision },
                params,
              });
        if (!scope.isCurrent()) return { kind: 'session_changed' };
        const status = response.response.status;
        if (status === 401) {
          await scope.signOut();
          return { kind: 'unauthenticated' };
        }
        if (status !== 201)
          return {
            kind:
              status === 403
                ? 'forbidden'
                : status === 404
                  ? 'not_found'
                  : status === 409
                    ? 'conflict'
                    : status === 429
                      ? 'rate_limited'
                      : [400, 413, 422].includes(status)
                        ? 'invalid'
                        : 'uncertain',
          };
        const row = response.data;
        if (
          !row ||
          !uuid.safeParse(row.id).success ||
          row.athleteId !== scope.ownerId ||
          row.createdById !== scope.ownerId ||
          row.programAssignmentId !== null ||
          row.programWorkoutId !== null ||
          !['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(row.status)
        )
          return { kind: 'uncertain' };
        pending.delete(intent);
        return { kind: 'saved', id: row.id };
      } catch {
        return { kind: scope.isCurrent() ? 'uncertain' : 'session_changed' };
      } finally {
        inFlight.delete(intent);
      }
    },
  };
}
