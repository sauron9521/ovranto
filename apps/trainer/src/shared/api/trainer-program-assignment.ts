import { isProgramUuid } from '@/shared/lib/program-draft-schedule';
import type { ProgramVersionSummary } from '@/shared/lib/program-version';
import { loadTrainerProgram } from './trainer-programs';
import { loadTrainerPublishedVersion } from './trainer-program-versions';
import { loadTrainerClients, type TrainerClientsResult } from './trainer-clients';
import { loadTrainerClientProgress } from './trainer-client-progress';

type Clients = Extract<TrainerClientsResult, { kind: 'ready' }>;
export type ProgramAssignmentChoice =
  | {
      kind: 'ready';
      version: ProgramVersionSummary;
      clients: Clients;
      selection: { id: string; email: string } | null;
      selectionUnavailable: boolean;
    }
  | { kind: 'unauthenticated' | 'forbidden' | 'not_found' | 'unavailable' | 'ineligible' };

/** Authorize the fixed published version before loading any athlete contact data. */
export async function loadProgramAssignmentChoice(
  cookie: string,
  programId: string,
  versionId: string,
  page: number,
  relationId: string | string[] | undefined,
  origin?: string,
  send: typeof fetch = fetch,
  verifiedAccountId?: string,
): Promise<ProgramAssignmentChoice> {
  if (!cookie) return { kind: 'unauthenticated' };
  if (!isProgramUuid(programId) || !isProgramUuid(versionId)) return { kind: 'not_found' };
  const program = await loadTrainerProgram(cookie, programId, origin, send, verifiedAccountId);
  if (program.kind !== 'ready') return { kind: program.kind };
  if (program.status !== 'PUBLISHED') return { kind: 'ineligible' };
  const version = await loadTrainerPublishedVersion(cookie, programId, versionId, origin, send);
  if (version.kind !== 'ready') return { kind: version.kind };
  const clients = await loadTrainerClients(cookie, page, origin, send, verifiedAccountId);
  if (clients.kind !== 'ready') return { kind: clients.kind };
  if (
    !isProgramUuid(clients.trainerId) ||
    clients.trainerId.toLowerCase() !== program.trainerId.toLowerCase()
  )
    return { kind: 'unavailable' };
  const ids = new Set<string>();
  for (const client of clients.clients) {
    if (
      !isProgramUuid(client.id) ||
      !isProgramUuid(client.athleteId) ||
      ids.has(client.id.toLowerCase()) ||
      client.email.length > 320 ||
      !/^\S+@[^\s@]+\.[^\s@]+$/.test(client.email)
    )
      return { kind: 'unavailable' };
    ids.add(client.id.toLowerCase());
  }
  if (
    clients.totalPages !== Math.ceil(clients.total / 8) ||
    clients.clients.length > Math.max(0, clients.total - (page - 1) * 8)
  )
    return { kind: 'unavailable' };
  const selected = isProgramUuid(relationId)
    ? clients.clients.find((client) => client.id.toLowerCase() === relationId.toLowerCase())
    : undefined;
  let selection = null;
  if (selected) {
    // Recheck the active, trainer-owned collaboration before showing a commit action.
    const fresh = await loadTrainerClientProgress(cookie, selected.id, origin, send);
    if (fresh.kind !== 'ready') return { kind: fresh.kind };
    if (
      fresh.trainerId.toLowerCase() !== clients.trainerId.toLowerCase() ||
      fresh.athleteId.toLowerCase() !== selected.athleteId.toLowerCase() ||
      fresh.clientEmail !== selected.email
    )
      return { kind: 'unavailable' };
    selection = { id: selected.id, email: fresh.clientEmail };
  }
  return {
    kind: 'ready',
    version: version.version,
    clients: { ...clients, totalPages: Math.min(clients.totalPages, 10000) },
    selection,
    selectionUnavailable: relationId !== undefined && !selection,
  };
}
