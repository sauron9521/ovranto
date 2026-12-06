import {
  folderArchiveAccess,
  templateAccess,
  templateDestinationAccess,
} from '../domain/template-ownership.policy.js';

describe('private reusable template ownership', () => {
  const principal = { id: 'owner', canUseLibrary: true };
  const denied = { ...principal, canUseLibrary: false };
  const row = { id: 'folder', ownerId: 'owner', archivedAt: null };
  const archived = { ...row, archivedAt: new Date() };
  const foreign = { ...row, ownerId: 'other' };
  it('allows owned reads and writes, hides foreign and missing resources', () => {
    expect(templateAccess(principal, row, 'read')).toBe('allowed');
    expect(templateAccess(principal, row, 'write')).toBe('allowed');
    for (const target of [null, foreign])
      for (const intent of ['read', 'write'] as const)
        expect(templateAccess(principal, target, intent)).toBe('not_found');
  });
  it('denies revoked capability and keeps archived resources read-only', () => {
    expect(templateAccess(denied, row, 'read')).toBe('forbidden');
    expect(templateAccess(denied, row, 'write')).toBe('forbidden');
    expect(templateAccess(principal, archived, 'read')).toBe('allowed');
    expect(templateAccess(principal, archived, 'write')).toBe('archived');
  });
  it('permits root and owned active folders only', () => {
    expect(templateDestinationAccess(denied, null, null)).toBe('forbidden');
    expect(templateDestinationAccess(principal, null, null)).toBe('allowed');
    expect(templateDestinationAccess(principal, row.id, row)).toBe('allowed');
    expect(templateDestinationAccess(principal, row.id, foreign)).toBe('not_found');
    expect(templateDestinationAccess(principal, 'other-id', row)).toBe('not_found');
    expect(templateDestinationAccess(principal, row.id, null)).toBe('not_found');
    expect(templateDestinationAccess(principal, row.id, archived)).toBe('archived');
  });
  it('blocks archiving a nonempty folder without granting foreign access', () => {
    expect(folderArchiveAccess(principal, row, 0)).toBe('allowed');
    expect(folderArchiveAccess(principal, row, 1)).toBe('not_empty');
    expect(folderArchiveAccess(principal, foreign, 0)).toBe('not_found');
    expect(folderArchiveAccess(principal, archived, 0)).toBe('archived');
    expect(folderArchiveAccess(denied, row, 0)).toBe('forbidden');
  });
});
