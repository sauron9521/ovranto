'use client';

import type { Locale } from '@ovranto/i18n';
import { Button, Input } from '@ovranto/ui-web';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { useRef, useState, type SubmitEvent } from 'react';
import { getTrainerCopy } from '@/shared/i18n/copy';
import {
  folderLimit,
  libraryHref,
  previousTemplatePage,
  type LibraryQuery,
  type TemplateFolder,
} from '@/shared/lib/template-library';
import {
  writeTemplateFolder,
  type FolderIntent,
  type FolderWriteResult,
} from '../lib/write-template-folder';

export function TemplateFolderManager({
  folders,
  query,
  selectedId,
  total,
  totalPages,
}: {
  folders: TemplateFolder[];
  query: LibraryQuery;
  selectedId: string | null;
  total: number;
  totalPages: number;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const active = query.folderStatus === 'active';
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<FolderWriteResult | null>(null);
  const [name, setName] = useState('');
  const [edit, setEdit] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const blocked = pending || (result !== null && result.kind !== 'invalid');
  async function run(intent: FolderIntent) {
    if (lock.current || blocked) return;
    lock.current = true;
    setPending(true);
    setResult(null);
    const outcome = await writeTemplateFolder(intent);
    setResult(outcome);
    setPending(false);
    if (outcome.kind === 'invalid') lock.current = false;
  }
  function create(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void run({ kind: 'create', name });
  }
  function rename(event: SubmitEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    void run({ kind: 'rename', id, name: editName });
  }
  function move(index: number, delta: number) {
    const expectedIds = folders.map((folder) => folder.id),
      folderIds = [...expectedIds];
    const to = index + delta;
    if (to < 0 || to >= folderIds.length) return;
    [folderIds[index], folderIds[to]] = [folderIds[to]!, folderIds[index]!];
    void run({ kind: 'reorder', expectedIds, folderIds });
  }
  const messages = {
    saved: t.templateFolderSaved,
    invalid: t.templateFolderInvalid,
    conflict: t.templateFolderConflict,
    unauthenticated: t.signInRequired,
    forbidden: t.trainerAccessDenied,
    not_found: t.templateFolderNotFound,
    rate_limited: t.templateFolderRateLimited,
    uncertain: t.templateFolderUncertain,
  };
  const linkClass =
    'block min-w-0 rounded-lg px-3 py-2 font-medium break-words hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring';
  return (
    <aside
      aria-labelledby="template-folder-title"
      className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4"
    >
      <h2 id="template-folder-title" className="text-xl font-semibold">
        {t.templateFolders}
      </h2>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="touch" variant={active ? 'default' : 'outline'}>
          <Link
            prefetch={false}
            href={libraryHref({ ...query, folderStatus: 'active', folderPage: 1 })}
            aria-current={active ? 'page' : undefined}
          >
            {t.templateActive}
          </Link>
        </Button>
        <Button asChild size="touch" variant={active ? 'outline' : 'default'}>
          <Link
            prefetch={false}
            href={libraryHref({ ...query, folderStatus: 'archived', folderPage: 1 })}
            aria-current={!active ? 'page' : undefined}
          >
            {t.templateArchived}
          </Link>
        </Button>
      </div>
      <Link
        prefetch={false}
        className={linkClass + (selectedId === null ? ' bg-primary/10 text-primary' : '')}
        aria-current={selectedId === null ? 'page' : undefined}
        href={libraryHref({ ...query, folderId: undefined, page: 1 })}
      >
        {t.templateRoot}
      </Link>
      {active && (
        <form onSubmit={create} className="space-y-2">
          <label htmlFor="new-folder" className="text-sm font-medium">
            {t.templateFolderName}
          </label>
          <Input
            id="new-folder"
            value={name}
            onChange={(e) => setName(e.target.value)}
            minLength={2}
            maxLength={120}
            required
            disabled={blocked || total >= folderLimit}
          />
          <Button type="submit" size="touch" disabled={blocked || total >= folderLimit}>
            {t.templateCreateFolder}
          </Button>
          <p className="text-xs text-muted-foreground">{t.templateFolderLimit}</p>
        </form>
      )}
      <p className="text-sm text-muted-foreground">
        {t.templateCount}: {total}
      </p>
      {folders.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {total > 0 ? t.templatePageEmpty : t.templateFoldersEmpty}
        </p>
      ) : (
        <ul className="space-y-2">
          {folders.map((folder, index) => (
            <li key={folder.id} className="min-w-0 space-y-2 rounded-lg border border-border p-2">
              <Link
                prefetch={false}
                className={
                  linkClass + (selectedId === folder.id ? ' bg-primary/10 text-primary' : '')
                }
                aria-current={selectedId === folder.id ? 'page' : undefined}
                href={libraryHref({
                  ...query,
                  folderId: folder.id,
                  status: folder.archivedAt ? 'archived' : 'active',
                  page: 1,
                })}
              >
                {folder.name}
              </Link>
              {active && (
                <>
                  {edit === folder.id ? (
                    <form className="space-y-2" onSubmit={(event) => rename(event, folder.id)}>
                      <label className="text-sm" htmlFor={'rename-' + folder.id}>
                        {t.templateFolderName}
                      </label>
                      <Input
                        id={'rename-' + folder.id}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        minLength={2}
                        maxLength={120}
                        required
                        disabled={blocked}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button size="touch" type="submit" disabled={blocked}>
                          {t.templateSave}
                        </Button>
                        <Button
                          size="touch"
                          type="button"
                          variant="outline"
                          disabled={blocked}
                          onClick={() => setEdit(null)}
                        >
                          {t.templateCancel}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="touch"
                        variant="outline"
                        disabled={blocked || edit !== null}
                        onClick={() => {
                          setEdit(folder.id);
                          setEditName(folder.name);
                        }}
                      >
                        {t.templateRenameFolder}
                      </Button>
                      <Button
                        size="touch"
                        variant="outline"
                        disabled={blocked || edit !== null}
                        onClick={() => {
                          if (window.confirm(t.templateArchiveConfirm))
                            void run({ kind: 'archive', id: folder.id });
                        }}
                      >
                        {t.templateArchiveFolder}
                      </Button>
                      <Button
                        size="touch"
                        variant="outline"
                        aria-label={t.templateMoveUp + ': ' + folder.name}
                        disabled={blocked || edit !== null || index === 0}
                        onClick={() => move(index, -1)}
                      >
                        ↑
                      </Button>
                      <Button
                        size="touch"
                        variant="outline"
                        aria-label={t.templateMoveDown + ': ' + folder.name}
                        disabled={blocked || edit !== null || index === folders.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        ↓
                      </Button>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {pending && <p role="status">{t.templateSaving}</p>}
      {result && (
        <p role={result.kind === 'saved' ? 'status' : 'alert'} className="text-sm">
          {messages[result.kind]}
        </p>
      )}
      {result && result.kind !== 'invalid' && (
        <Button size="touch" variant="outline" onClick={() => window.location.reload()}>
          {t.templateReload}
        </Button>
      )}
      {!active && (query.folderPage > 1 || query.folderPage < totalPages) && (
        <nav aria-label={t.templateFolders} className="flex flex-wrap gap-2">
          {query.folderPage > 1 && (
            <Button asChild size="touch" variant="outline">
              <Link
                prefetch={false}
                href={libraryHref({
                  ...query,
                  folderPage: previousTemplatePage(query.folderPage, totalPages),
                })}
              >
                {t.previousPage}
              </Link>
            </Button>
          )}
          {query.folderPage < totalPages && (
            <Button asChild size="touch" variant="outline">
              <Link
                prefetch={false}
                href={libraryHref({ ...query, folderPage: query.folderPage + 1 })}
              >
                {t.nextPage}
              </Link>
            </Button>
          )}
        </nav>
      )}
    </aside>
  );
}
