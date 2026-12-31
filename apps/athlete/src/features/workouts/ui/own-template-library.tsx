'use client';

import { useRef, useState, type SubmitEvent } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import {
  ownLibraryHref,
  ownLibraryPath,
  type LibraryQuery,
  type OwnFolder,
} from '../lib/own-template';
import type { OwnLibrary } from '../api/own-template-server';
import { writeOwnFolder, type FolderIntent, type FolderResult } from '../api/write-own-folder';

export function OwnTemplateLibrary({
  query,
  library,
}: {
  query: LibraryQuery;
  library: OwnLibrary;
}) {
  const t = useTranslations('web.ownTemplates'),
    common = useTranslations('web.receivedTemplates'),
    onAuthFailure = useAuthFailure();
  const [name, setName] = useState(''),
    [rename, setRename] = useState(library.folder?.name ?? '');
  const [pending, setPending] = useState(false),
    [result, setResult] = useState<FolderResult | null>(null);
  const lock = useRef(false);
  const blocked = pending || (result !== null && result.kind !== 'invalid');
  const lost =
    result?.kind === 'unauthenticated' ||
    result?.kind === 'forbidden' ||
    result?.kind === 'not_found';
  const href = (changes: Partial<LibraryQuery>) => ownLibraryHref({ ...query, ...changes });
  async function write(intent: FolderIntent) {
    if (lock.current || blocked) return;
    if (intent.kind === 'archive' && !window.confirm(t('archiveConfirm'))) return;
    lock.current = true;
    setPending(true);
    setResult(null);
    const outcome = await writeOwnFolder(intent);
    if (outcome.kind === 'unauthenticated') onAuthFailure({ status: 401 });
    setResult(outcome);
    setPending(false);
    if (outcome.kind === 'invalid') lock.current = false;
  }
  function submit(event: SubmitEvent<HTMLFormElement>, intent: FolderIntent) {
    event.preventDefault();
    void write(intent);
  }
  function reorder(folder: OwnFolder, delta: number) {
    if (query.folderStatus !== 'active' || library.folders.data.length !== library.folders.total)
      return;
    const ids = library.folders.data.map((row) => row.id),
      index = ids.indexOf(folder.id),
      to = index + delta;
    if (index < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[index], next[to]] = [next[to]!, next[index]!];
    void write({ kind: 'reorder', expectedIds: ids, folderIds: next });
  }
  const feedback = {
    saved: t('folderSaved'),
    invalid: t('folderInvalid'),
    conflict: t('folderConflict'),
    unauthenticated: common('forbidden'),
    forbidden: common('forbidden'),
    not_found: common('unavailable'),
    rate_limited: common('rateLimited'),
    uncertain: t('folderUncertain'),
  };
  const reloadHref =
    library.folder && result?.kind === 'saved'
      ? href({ folderId: null, page: 1 })
      : ownLibraryHref(query);
  return (
    <section className="space-y-4">
      {result && <p role={result.kind === 'saved' ? 'status' : 'alert'}>{feedback[result.kind]}</p>}
      {blocked && !pending && !lost && (
        <Button type="button" variant="outline" onClick={() => window.location.assign(reloadHref)}>
          {t('reload')}
        </Button>
      )}
      {!lost && (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <aside className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
            <h2 className="text-xl font-semibold">{t('folders')}</h2>
            <nav className="flex flex-wrap gap-2" aria-label={t('folders')}>
              {(['active', 'archived'] as const).map((status) => (
                <Button
                  key={status}
                  asChild
                  variant={query.folderStatus === status ? 'default' : 'outline'}
                >
                  <Link prefetch={false} href={href({ folderStatus: status, folderPage: 1 })}>
                    {t(status)}
                  </Link>
                </Button>
              ))}
            </nav>
            <Button asChild variant={query.folderId === null ? 'default' : 'outline'}>
              <Link prefetch={false} href={href({ folderId: null, page: 1 })}>
                {t('root')}
              </Link>
            </Button>
            {library.folders.data.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {query.folderPage > Math.max(1, library.folders.totalPages)
                  ? common('pageEmpty')
                  : t('folderEmpty')}
              </p>
            ) : (
              <ul className="space-y-2">
                {library.folders.data.map((folder, i) => (
                  <li key={folder.id} className="min-w-0 space-y-2 rounded-lg border p-2">
                    <Link
                      prefetch={false}
                      aria-current={query.folderId === folder.id ? 'page' : undefined}
                      className="block break-words underline-offset-4 hover:underline"
                      href={href({
                        folderId: folder.id,
                        status: folder.archivedAt ? 'archived' : 'active',
                        page: 1,
                      })}
                    >
                      {folder.name}
                    </Link>
                    {query.folderStatus === 'active' && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={blocked || i === 0}
                          aria-label={t('up') + ': ' + folder.name}
                          onClick={() => reorder(folder, -1)}
                        >
                          ↑
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={blocked || i === library.folders.data.length - 1}
                          aria-label={t('down') + ': ' + folder.name}
                          onClick={() => reorder(folder, 1)}
                        >
                          ↓
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              {query.folderPage > 1 && (
                <Button asChild variant="outline">
                  <Link
                    prefetch={false}
                    href={href({
                      folderPage: Math.max(
                        1,
                        Math.min(query.folderPage - 1, library.folders.totalPages),
                      ),
                    })}
                  >
                    {common('previous')}
                  </Link>
                </Button>
              )}
              {query.folderPage < library.folders.totalPages && (
                <Button asChild variant="outline">
                  <Link prefetch={false} href={href({ folderPage: query.folderPage + 1 })}>
                    {common('next')}
                  </Link>
                </Button>
              )}
            </div>
            {query.folderStatus === 'active' && (
              <form
                className="space-y-2 border-t pt-3"
                onSubmit={(event) => submit(event, { kind: 'create', name })}
              >
                <label className="block text-sm">
                  {t('folderName')}
                  <input
                    className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3"
                    value={name}
                    maxLength={120}
                    disabled={blocked}
                    onChange={(e) => {
                      setName(e.target.value);
                      setResult(null);
                    }}
                  />
                </label>
                <Button
                  type="submit"
                  disabled={blocked || name.trim().length < 2 || library.folders.total >= 100}
                >
                  {t('createFolder')}
                </Button>
              </form>
            )}
          </aside>
          <section className="min-w-0 space-y-4">
            <h2 className="break-words text-xl font-semibold">
              {library.folder?.name ?? t('root')}
            </h2>
            {library.folder?.archivedAt && (
              <p className="text-sm text-muted-foreground">{t('archived')}</p>
            )}
            {library.folder && !library.folder.archivedAt && (
              <div className="space-y-2 rounded-xl border bg-card p-4">
                <form
                  className="space-y-2"
                  onSubmit={(event) =>
                    submit(event, { kind: 'rename', id: library.folder!.id, name: rename })
                  }
                >
                  <label className="block text-sm">
                    {t('renameFolder')}
                    <input
                      className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-3"
                      value={rename}
                      maxLength={120}
                      disabled={blocked}
                      onChange={(e) => {
                        setRename(e.target.value);
                        setResult(null);
                      }}
                    />
                  </label>
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={
                      blocked || rename.trim().length < 2 || rename.trim() === library.folder.name
                    }
                  >
                    {t('renameFolder')}
                  </Button>
                </form>
                <Button
                  type="button"
                  variant="outline"
                  disabled={blocked}
                  onClick={() => void write({ kind: 'archive', id: library.folder!.id })}
                >
                  {t('archiveFolder')}
                </Button>
              </div>
            )}
            <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
              {(['active', 'archived'] as const).map((status) => (
                <Button
                  key={status}
                  asChild
                  variant={query.status === status ? 'default' : 'outline'}
                >
                  <Link prefetch={false} href={href({ status, page: 1 })}>
                    {t(status)}
                  </Link>
                </Button>
              ))}
            </nav>
            {query.status === 'active' && !library.folder?.archivedAt && (
              <Button asChild>
                <Link
                  prefetch={false}
                  href={
                    ownLibraryPath + '/new' + (query.folderId ? '?folderId=' + query.folderId : '')
                  }
                >
                  {t('newTemplate')}
                </Link>
              </Button>
            )}
            {query.status === 'active' && !library.folder?.archivedAt && (
              <Button asChild variant="outline">
                <Link
                  prefetch={false}
                  href={
                    ownLibraryPath +
                    '/order' +
                    (query.folderId ? '?folderId=' + query.folderId : '')
                  }
                >
                  {t('order')}
                </Link>
              </Button>
            )}
            {!library.templates.data.length ? (
              <p>
                {query.page > Math.max(1, library.templates.totalPages)
                  ? common('pageEmpty')
                  : t('empty')}
              </p>
            ) : (
              <ul className="space-y-3">
                {library.templates.data.map((row) => (
                  <li key={row.id} className="min-w-0 space-y-2 rounded-xl border bg-card p-4">
                    <h3 className="break-words font-semibold">{row.title}</h3>
                    {row.notes && (
                      <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">
                        {row.notes}
                      </p>
                    )}
                    <Button asChild variant="outline">
                      <Link prefetch={false} href={ownLibraryPath + '/' + row.id}>
                        {common('open')}
                      </Link>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
              {query.page > 1 && (
                <Button asChild variant="outline">
                  <Link
                    prefetch={false}
                    href={href({
                      page: Math.max(1, Math.min(query.page - 1, library.templates.totalPages)),
                    })}
                  >
                    {common('previous')}
                  </Link>
                </Button>
              )}
              {query.page < library.templates.totalPages && (
                <Button asChild variant="outline">
                  <Link prefetch={false} href={href({ page: query.page + 1 })}>
                    {common('next')}
                  </Link>
                </Button>
              )}
            </nav>
          </section>
        </div>
      )}
    </section>
  );
}
