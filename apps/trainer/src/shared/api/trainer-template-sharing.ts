import { hasConsistentTemplateSharePage } from '@ovranto/api-client/received-template';
import { createTrainerServerApiClient, readTrainerAccount } from './trainer-server-api';
import { loadTrainerTemplateEditor } from './trainer-template-editor';
import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import {
  canShareTemplate,
  parseShare,
  parseShareClient,
  parseSharePage,
  shareClientPageSize,
  sharePageSize,
  type ShareClient,
  type TemplateShare,
} from '@/shared/lib/template-share';
import type { TemplateSnapshot } from '@/shared/lib/template-editor';

type Failure = {
  kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' | 'ineligible';
};
type Page<T> = { data: T[]; total: number; totalPages: number };
type Choice =
  | {
      kind: 'ready';
      snapshot: TemplateSnapshot;
      trainerId: string;
      clients: Page<ShareClient>;
      selection: ShareClient | null;
      selectionUnavailable: boolean;
    }
  | Failure;
type Shares = { kind: 'ready'; trainerId: string; receipts: Page<TemplateShare> } | Failure;
function failure(status: number): Failure {
  return {
    kind:
      status === 401
        ? 'unauthenticated'
        : status === 403
          ? 'forbidden'
          : status === 404
            ? 'not_found'
            : 'unavailable',
  };
}
function validPage(page: number) {
  return Number.isSafeInteger(page) && page >= 1 && page <= 10000;
}
export async function loadTemplateShareChoice(
  cookie: string,
  id: string,
  page: number,
  relationId: unknown,
  origin?: string,
  send: typeof fetch = fetch,
  verifiedAccountId?: string,
): Promise<Choice> {
  if (!cookie) return { kind: 'unauthenticated' };
  if (!validPage(page)) return { kind: 'unavailable' };
  const result = await loadTrainerTemplateEditor(cookie, { id }, origin, send, verifiedAccountId);
  if (result.kind !== 'ready') return result;
  const { snapshot, trainerId } = result;
  if (!snapshot || !canShareTemplate(snapshot)) return { kind: 'ineligible' };
  try {
    const api = createTrainerServerApiClient(cookie, origin, send);
    const response = await api.GET('/v1/trainer-athletes', {
      params: { query: { page, limit: shareClientPageSize, status: 'ACTIVE', scope: 'trainer' } },
    });
    if (response.response.status !== 200) return failure(response.response.status);
    const clients = parseSharePage(response.data, page, shareClientPageSize, (row) =>
      parseShareClient(row, trainerId),
    );
    // The API enforces one open relationship per trainer/athlete pair.
    // Inconsistent recipient pages must not lead to a detail read or grant.
    if (
      !clients ||
      new Set(clients.data.map((row) => row.athleteId.toLowerCase())).size !== clients.data.length
    )
      return { kind: 'unavailable' };
    let selection: ShareClient | null = null;
    const chosen = isProgramUuid(relationId)
      ? clients.data.find((row) => row.id === relationId)
      : undefined;
    if (chosen) {
      const fresh = await api.GET('/v1/trainer-athletes/{id}', {
        params: { path: { id: chosen.id } },
      });
      if (fresh.response.status !== 200) return failure(fresh.response.status);
      selection = parseShareClient(fresh.data, trainerId);
      if (
        !selection ||
        selection.id !== chosen.id ||
        selection.athleteId !== chosen.athleteId ||
        selection.email !== chosen.email
      )
        return { kind: 'unavailable' };
    }
    return {
      kind: 'ready',
      snapshot,
      trainerId,
      clients,
      selection,
      selectionUnavailable: relationId !== undefined && !selection,
    };
  } catch {
    return { kind: 'unavailable' };
  }
}
export async function loadIssuedTemplateShares(
  cookie: string,
  page: number,
  origin?: string,
  send: typeof fetch = fetch,
  verifiedAccountId?: string,
): Promise<Shares> {
  if (!cookie) return { kind: 'unauthenticated' };
  if (!validPage(page)) return { kind: 'unavailable' };
  try {
    const api = createTrainerServerApiClient(cookie, origin, send);
    const account = await readTrainerAccount(api, verifiedAccountId);
    if (account.kind !== 'ready') return account;
    const trainerId = account.id;
    const response = await api.GET('/v1/template-shares', {
      params: { query: { direction: 'issued', page, limit: sharePageSize } },
    });
    if (response.response.status !== 200) return failure(response.response.status);
    const receipts = parseSharePage(response.data, page, sharePageSize, (raw) => {
      const row = parseShare(raw);
      return row?.trainerId === trainerId ? row : null;
    });
    if (
      !receipts ||
      !hasConsistentTemplateSharePage(receipts.data) ||
      receipts.data.some((row, i) => i > 0 && row.grantedAt > receipts.data[i - 1]!.grantedAt)
    )
      return { kind: 'unavailable' };
    return { kind: 'ready', trainerId, receipts };
  } catch {
    return { kind: 'unavailable' };
  }
}
