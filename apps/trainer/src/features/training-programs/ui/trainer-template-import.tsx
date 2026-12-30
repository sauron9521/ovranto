'use client';

import type { Locale } from '@ovranto/i18n';
import { Button } from '@ovranto/ui-web';
import { useLocale } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { getTrainerCopy } from '@/shared/i18n/copy';
import {
  previousTemplatePage,
  type TemplateFolder,
  type TemplateSummary,
} from '@/shared/lib/template-library';
import {
  readImportFolders,
  readImportTemplates,
  readImportTemplate,
  TemplateImportReadError,
} from '../lib/read-import-templates';
import type { TemplateSnapshot } from '@/shared/lib/template-editor';

type Preview = Awaited<ReturnType<typeof readImportTemplate>>;
export function TrainerTemplateImport({
  trainerId,
  slots,
  disabled,
  onImport,
}: {
  trainerId: string;
  slots: number[];
  disabled: boolean;
  onImport: (
    snapshot: TemplateSnapshot,
    slot: number,
    names: ReadonlyMap<string, string>,
  ) => boolean;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const [opened, setOpened] = useState(false);
  const [folders, setFolders] = useState<TemplateFolder[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [rows, setRows] = useState<TemplateSummary[]>([]);
  const [page, setPage] = useState(1),
    [pages, setPages] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<TemplateImportReadError['kind'] | null>(null);
  const [added, setAdded] = useState(false);
  const request = useRef<AbortController | null>(null);
  const staged = useRef(false);
  const destination = slot !== null && slots.includes(slot) ? slot : slots[0];
  useEffect(() => () => request.current?.abort(), []);
  function begin() {
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    setLoading(true);
    setError(null);
    setPreview(null);
    setAdded(false);
    return next;
  }
  function fail(c: AbortController, e: unknown) {
    if (c.signal.aborted) return;
    setError(e instanceof TemplateImportReadError ? e.kind : 'unavailable');
    setRows([]);
    setFolders([]);
    setPreview(null);
    setLoading(false);
  }
  async function open() {
    if (disabled) return;
    staged.current = false;
    setOpened(true);
    setFolderId(null);
    setPage(1);
    setRows([]);
    setFolders([]);
    const c = begin();
    try {
      const nextFolders = await readImportFolders(c.signal);
      const result = await readImportTemplates(null, 1, c.signal);
      if (c.signal.aborted) return;
      setFolders(nextFolders);
      setRows(result.data);
      setPages(result.totalPages);
      setLoading(false);
    } catch (e) {
      fail(c, e);
    }
  }
  async function list(next: string | null, nextPage: number) {
    if (disabled || loading) return;
    setFolderId(next);
    setPage(nextPage);
    setRows([]);
    const c = begin();
    try {
      const result = await readImportTemplates(next, nextPage, c.signal);
      if (c.signal.aborted) return;
      setRows(result.data);
      setPages(result.totalPages);
      setLoading(false);
    } catch (e) {
      fail(c, e);
    }
  }
  async function choose(id: string) {
    if (disabled || loading) return;
    const c = begin();
    try {
      const result = await readImportTemplate(id, folderId, trainerId, c.signal);
      if (c.signal.aborted) return;
      setPreview(result);
      setLoading(false);
    } catch (e) {
      fail(c, e);
    }
  }
  function close() {
    request.current?.abort();
    setOpened(false);
    setLoading(false);
    setRows([]);
    setFolders([]);
    setPreview(null);
    setError(null);
  }
  function stage() {
    if (disabled || loading || !preview || destination === undefined || staged.current) return;
    staged.current = true;
    if (onImport(preview.snapshot, destination, preview.names)) {
      close();
      setAdded(true);
    } else staged.current = false;
  }
  const errors = {
    access: t.programTemplateUnavailable,
    unavailable: t.programTemplateUnavailable,
    invalid: t.programTemplateInvalid,
    limit: t.programTemplateLimit,
  };
  return (
    <section
      className="min-w-0 space-y-3 rounded-xl border bg-card p-4"
      aria-label={t.programTemplateImport}
    >
      <h2 className="font-semibold">{t.programTemplateImport}</h2>
      <p className="text-xs text-muted-foreground">{t.programTemplateImportHint}</p>
      {!slots.length && <p className="text-sm">{t.programTemplateNoSlot}</p>}
      {!opened ? (
        <Button
          type="button"
          size="touch"
          variant="outline"
          disabled={disabled || !slots.length}
          onClick={() => void open()}
        >
          {t.programTemplateChoose}
        </Button>
      ) : (
        <>
          <Button type="button" variant="outline" size="touch" onClick={close}>
            {t.templateCancel}
          </Button>
          {loading && <p role="status">{t.programTemplateLoading}</p>}
          {error ? (
            <>
              <p role="alert">{errors[error]}</p>
              <Button
                type="button"
                variant="outline"
                size="touch"
                disabled={disabled}
                onClick={() => void open()}
              >
                {t.programTemplateReload}
              </Button>
            </>
          ) : (
            <>
              <fieldset disabled={disabled || loading} className="min-w-0 space-y-3">
                <label className="block text-sm">
                  {t.templateFolders}
                  <select
                    className="mt-1 block w-full rounded border bg-background p-2"
                    value={folderId ?? ''}
                    onChange={(e) => void list(e.target.value || null, 1)}
                  >
                    <option value="">{t.templateRoot}</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </label>
                {!loading && rows.length === 0 && (
                  <p>{page > 1 ? t.templatePageEmpty : t.templateListEmpty}</p>
                )}
                <ul className="space-y-2">
                  {rows.map((row) => (
                    <li key={row.id}>
                      <Button
                        type="button"
                        variant="outline"
                        size="touch"
                        className="h-auto w-full whitespace-normal break-words"
                        aria-pressed={preview?.snapshot.summary.id === row.id}
                        onClick={() => void choose(row.id)}
                      >
                        {row.title}
                      </Button>
                    </li>
                  ))}
                </ul>
                {!loading && (page > 1 || page < pages) && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={page <= 1}
                      onClick={() => void list(folderId, previousTemplatePage(page, pages))}
                    >
                      {t.previousPage}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={page >= pages}
                      onClick={() => void list(folderId, page + 1)}
                    >
                      {t.nextPage}
                    </Button>
                  </div>
                )}
                {preview && (
                  <div className="space-y-2 rounded-lg border p-3">
                    <p className="text-xs text-muted-foreground">{t.programTemplateReview}</p>
                    <h3 className="break-words font-medium">{preview.snapshot.draft.title}</h3>
                    <p className="whitespace-pre-wrap break-words text-sm">
                      {preview.snapshot.draft.notes}
                    </p>
                    <ol className="space-y-2 text-sm">
                      {preview.snapshot.draft.exercises.map((ex) => (
                        <li key={ex.key} className="break-words">
                          <p>
                            {preview.names.get(ex.exerciseId)} · {ex.sets.length}{' '}
                            {t.programExerciseSets}
                          </p>
                          {ex.notes && <p className="text-muted-foreground">{ex.notes}</p>}
                          {ex.sets.map((set, i) => (
                            <p key={set.key} className="text-xs text-muted-foreground">
                              {i + 1}. {set.fields.setType}{' '}
                              {set.fields.plannedReps &&
                                ' · ' + set.fields.plannedReps + ' ' + t.programSetReps}
                              {set.fields.plannedWeightKg &&
                                ' · ' + set.fields.plannedWeightKg + ' kg'}
                              {set.fields.plannedDurationSeconds &&
                                ' · ' + set.fields.plannedDurationSeconds + ' s'}
                              {set.fields.plannedDistanceMeters &&
                                ' · ' + set.fields.plannedDistanceMeters + ' m'}
                              {set.fields.restSeconds &&
                                ' · ' + t.programSetRest + ': ' + set.fields.restSeconds}
                              {set.fields.targetRpe && ' · RPE ' + set.fields.targetRpe}
                              {set.fields.targetRir && ' · RIR ' + set.fields.targetRir}
                              {set.fields.notes && ' · ' + set.fields.notes}
                            </p>
                          ))}
                        </li>
                      ))}
                    </ol>
                    <label className="block text-sm">
                      {t.programDayDuplicateSlot}
                      <select
                        className="mt-1 block w-full rounded border bg-background p-2"
                        value={destination ?? ''}
                        onChange={(e) => setSlot(Number(e.target.value))}
                      >
                        {slots.map((value) => (
                          <option key={value} value={value}>
                            {t.programDayWeek} {Math.ceil(value / 7)} · {t.programDayNumber}{' '}
                            {((value - 1) % 7) + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button
                      type="button"
                      size="touch"
                      disabled={destination === undefined}
                      onClick={stage}
                    >
                      {t.programTemplateStage}
                    </Button>
                  </div>
                )}
              </fieldset>
            </>
          )}
        </>
      )}
      {added && <p role="status">{t.programTemplateStaged}</p>}
    </section>
  );
}
