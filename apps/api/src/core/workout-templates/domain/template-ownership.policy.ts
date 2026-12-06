/** Pure ownership/state policy. The caller must obtain current account
 * capability and authoritative rows under its transaction lock. */
export type TemplatePrincipal = {
  id: string;
  canUseLibrary: boolean;
};
export type OwnedTemplateRow = {
  ownerId: string;
  archivedAt: Date | null;
};
export type TemplateAccess = 'allowed' | 'not_found' | 'archived' | 'forbidden';

export function templateAccess(
  principal: TemplatePrincipal,
  row: OwnedTemplateRow | null,
  intent: 'read' | 'write',
): TemplateAccess {
  if (!principal.canUseLibrary) return 'forbidden';
  if (!row || row.ownerId !== principal.id) return 'not_found';
  if (intent === 'write' && row.archivedAt !== null) return 'archived';
  return 'allowed';
}

export function templateDestinationAccess(
  principal: TemplatePrincipal,
  folderId: string | null,
  folder: (OwnedTemplateRow & { id: string }) | null,
): TemplateAccess {
  if (!principal.canUseLibrary) return 'forbidden';
  if (folderId === null) return 'allowed';
  return templateAccess(principal, folder?.id === folderId ? folder : null, 'write');
}

/** Folder archival is non-destructive. Active templates must be moved or
 * archived first. Count only rows from the locked, owned folder. */
export function folderArchiveAccess(
  principal: TemplatePrincipal,
  folder: OwnedTemplateRow | null,
  activeTemplateCount: number,
): TemplateAccess | 'not_empty' {
  const access = templateAccess(principal, folder, 'write');
  if (access !== 'allowed') return access;
  return activeTemplateCount === 0 ? 'allowed' : 'not_empty';
}
