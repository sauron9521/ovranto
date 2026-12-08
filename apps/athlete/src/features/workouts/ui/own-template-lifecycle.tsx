'use client';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Button } from '@shared/ui/button';
import { useAuthFailure } from '@shared/api/use-auth-failure';
import {
  ownLibraryPath,
  ownLibraryHref,
  type OwnSnapshot,
  type OwnFolder,
  type OwnSummary,
} from '../lib/own-template';
import { moveRow } from '../lib/own-template-editor';
import {
  writeOwnLifecycle,
  writeOwnTemplateOrder,
  type LifecycleIntent,
  type LifecycleResult,
  type OrderResult,
} from '../api/write-own-template-lifecycle';

type FailureKind = Exclude<LifecycleResult['kind'], 'saved'>;
function useMessages() {
  const t = useTranslations('web.ownTemplates'),
    common = useTranslations('web.receivedTemplates');
  return {
    t,
    common,
    messages: {
      invalid: t('lifecycleInvalid'),
      conflict: t('lifecycleConflict'),
      uncertain: t('lifecycleUncertain'),
      unauthenticated: common('forbidden'),
      forbidden: common('forbidden'),
      not_found: common('unavailable'),
      rate_limited: common('rateLimited'),
    } satisfies Record<FailureKind, string>,
  };
}
function accessLost(result: { kind: string } | null) {
  return !!result && ['unauthenticated', 'forbidden', 'not_found'].includes(result.kind);
}
export function OwnTemplateLifecycle({
  snapshot,
  folders,
}: {
  snapshot: OwnSnapshot;
  folders: OwnFolder[];
}) {
  const { t, messages } = useMessages(),
    auth = useAuthFailure();
  const [folderId, setFolderId] = useState(snapshot.template.folderId ?? '');
  const [title, setTitle] = useState(snapshot.template.title);
  const [pending, setPending] = useState(false),
    [result, setResult] = useState<LifecycleResult | null>(null);
  const lock = useRef(false),
    blocked = pending || !!result,
    lost = accessLost(result);
  const archived = snapshot.template.archivedAt !== null;
  async function execute(intent: LifecycleIntent) {
    if (lock.current || blocked || archived) return;
    if (intent.kind === 'move' && intent.folderId === snapshot.template.folderId) return;
    if (
      intent.kind !== 'clone' &&
      !window.confirm(t(intent.kind === 'move' ? 'moveConfirm' : 'archiveTemplateConfirm'))
    )
      return;
    lock.current = true;
    setPending(true);
    const outcome = await writeOwnLifecycle(snapshot, intent);
    if (outcome.kind === 'unauthenticated') auth({ status: 401 });
    setResult(outcome);
    setPending(false);
  }
  return (
    <main className="mx-auto max-w-4xl space-y-5 px-4 py-8 sm:px-6">
      <Button asChild variant="outline">
        <Link
          prefetch={false}
          href={lost ? ownLibraryPath : ownLibraryPath + '/' + snapshot.template.id}
        >
          {t('back')}
        </Link>
      </Button>
      <h1 className="text-3xl font-semibold">{t('manage')}</h1>
      {!lost && (
        <>
          <h2 className="break-words text-xl font-medium">{snapshot.template.title}</h2>
          {archived ? (
            <p>{t('readOnly')}</p>
          ) : (
            <>
              <section className="space-y-3 rounded-xl border bg-card p-4">
                <label className="block text-sm">
                  {t('destination')}
                  <select
                    className="mt-1 min-h-11 w-full rounded-md border border-input bg-background p-2"
                    disabled={blocked}
                    value={folderId}
                    onChange={(e) => setFolderId(e.target.value)}
                  >
                    <option value="">{t('root')}</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  type="button"
                  variant="outline"
                  disabled={blocked || (folderId || null) === snapshot.template.folderId}
                  onClick={() => void execute({ kind: 'move', folderId: folderId || null })}
                >
                  {t('move')}
                </Button>
                <label className="block text-sm">
                  {t('copyName')}
                  <input
                    className="mt-1 min-h-11 w-full rounded-md border border-input bg-background p-2"
                    maxLength={120}
                    value={title}
                    disabled={blocked}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <p className="text-sm text-muted-foreground">{t('cloneHint')}</p>
                <Button
                  type="button"
                  disabled={blocked || title.trim().length < 2}
                  onClick={() => void execute({ kind: 'clone', title, folderId: folderId || null })}
                >
                  {t('clone')}
                </Button>
              </section>
              <section className="rounded-xl border bg-card p-4">
                <Button
                  type="button"
                  variant="outline"
                  disabled={blocked}
                  onClick={() => void execute({ kind: 'archive' })}
                >
                  {t('archiveTemplate')}
                </Button>
              </section>
            </>
          )}
        </>
      )}
      {pending && <p role="status">{t('saving')}</p>}
      {result?.kind === 'saved' && (
        <div className="space-y-3">
          <p role="status">{t('operationSaved')}</p>
          <Button asChild>
            <Link prefetch={false} href={ownLibraryPath + '/' + result.snapshot.template.id}>
              {t('openResult')}
            </Link>
          </Button>
        </div>
      )}
      {result && result.kind !== 'saved' && <p role="alert">{messages[result.kind]}</p>}
      {result && result.kind !== 'saved' && !lost && (
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>
          {t('reload')}
        </Button>
      )}
    </main>
  );
}
export function OwnTemplateOrder({
  initial,
  folderId,
  folderName,
}: {
  initial: OwnSummary[];
  folderId: string | null;
  folderName: string | null;
}) {
  const { t, messages } = useMessages(),
    auth = useAuthFailure();
  const [base, setBase] = useState(initial),
    [ids, setIds] = useState(initial.map((row) => row.id));
  const [pending, setPending] = useState(false),
    [result, setResult] = useState<OrderResult | null>(null);
  const lock = useRef(false);
  const dirty = ids.some((id, i) => id !== base[i]?.id);
  const blocked = pending || (!!result && result.kind !== 'saved'),
    lost = accessLost(result);
  const back = ownLibraryHref({
    folderId,
    folderStatus: 'active',
    folderPage: 1,
    status: 'active',
    page: 1,
  });
  useEffect(() => {
    if ((!dirty && !pending) || lost) return;
    function guard(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, pending, lost]);
  function move(index: number, delta: -1 | 1) {
    if (blocked || lock.current) return;
    setIds((current) => moveRow(current, index, delta));
    setResult(null);
  }
  async function save() {
    if (blocked || lock.current || !dirty || !window.confirm(t('orderConfirm'))) return;
    lock.current = true;
    setPending(true);
    setResult(null);
    const outcome = await writeOwnTemplateOrder(folderId, base, ids);
    if (outcome.kind === 'unauthenticated') auth({ status: 401 });
    if (outcome.kind === 'saved') {
      setBase(outcome.rows);
      setIds(outcome.rows.map((row) => row.id));
      lock.current = false;
    }
    setResult(outcome);
    setPending(false);
  }
  return (
    <main className="mx-auto max-w-4xl space-y-5 px-4 py-8 sm:px-6">
      <Button asChild variant="outline">
        <Link
          prefetch={false}
          href={lost ? ownLibraryPath : back}
          onClick={(e) => {
            if ((dirty || pending) && !lost && !window.confirm(t('leave'))) e.preventDefault();
          }}
        >
          {t('back')}
        </Link>
      </Button>
      <h1 className="text-3xl font-semibold">{t('order')}</h1>
      {!lost && (
        <>
          <h2 className="break-words text-xl font-medium">{folderName ?? t('root')}</h2>
          <p className="text-sm text-muted-foreground">{t('orderHint')}</p>
          {ids.length === 0 ? (
            <p>{t('empty')}</p>
          ) : (
            <ol className="space-y-2">
              {ids.map((id, i) => {
                const row = base.find((row) => row.id === id)!;
                return (
                  <li
                    key={id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3"
                  >
                    <span className="min-w-0 break-words">
                      {i + 1}. {row.title}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={blocked || i === 0}
                        aria-label={t('up') + ': ' + row.title}
                        onClick={() => move(i, -1)}
                      >
                        ↑
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={blocked || i === ids.length - 1}
                        aria-label={t('down') + ': ' + row.title}
                        onClick={() => move(i, 1)}
                      >
                        ↓
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={blocked || !dirty} onClick={() => void save()}>
              {pending ? t('saving') : t('saveOrder')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={blocked || !dirty}
              onClick={() => {
                setIds(base.map((row) => row.id));
                setResult(null);
              }}
            >
              {t('discard')}
            </Button>
          </div>
        </>
      )}
      {result?.kind === 'saved' && <p role="status">{t('orderSaved')}</p>}
      {result && result.kind !== 'saved' && <p role="alert">{messages[result.kind]}</p>}
      {blocked && !pending && !lost && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            if (!dirty || window.confirm(t('leave'))) window.location.reload();
          }}
        >
          {t('reload')}
        </Button>
      )}
    </main>
  );
}
