import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import {
  HistoryExportError,
  workoutResultFile,
  type WorkoutResult,
} from '@ovranto/api-client/history-export';
import { downloadFile } from '@shared/lib/download-file';
import { Button } from '@shared/ui/button';
import { exportWorkoutResult } from '../api/workout-history-export';
import { workoutQueryKeys } from '../lib/workout-query-keys';

export function WorkoutResultExport({
  id,
  owner,
  onDenied,
}: {
  id: string;
  owner: string;
  onDenied: (status: number) => void;
}) {
  const locale = useLocale() === 'en' ? 'en' : 'uk';
  const t = useTranslations('workouts.resultExport');
  const client = useQueryClient();
  const active = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<WorkoutResult | null>(null);
  const [notice, setNotice] = useState<
    'copied' | 'copyError' | 'shareError' | 'fileError' | 'failed' | 'rate' | null
  >(null);
  const close = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setLoading(false);
    setResult(null);
    setNotice(null);
  }, []);
  useLayoutEffect(() => {
    const hide = () => {
      if (document.hidden) close();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', close);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', close);
      active.current?.abort();
    };
  }, [close]);

  async function open() {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setLoading(true);
    setNotice(null);
    try {
      const data = await exportWorkoutResult(owner, id, locale, request.signal);
      if (!request.signal.aborted) setResult(data);
    } catch (error) {
      if (request.signal.aborted) return;
      active.current = null;
      const code = error instanceof HistoryExportError ? error.code : null;
      if (code === 401 || code === 403 || code === 404 || code === 'owner') {
        if (code === 'owner') client.clear();
        else client.removeQueries({ queryKey: workoutQueryKeys.detail(id) });
        onDenied(code === 'owner' ? 403 : code);
        return;
      }
      setNotice(code === 429 ? 'rate' : 'failed');
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }
  async function send(action: 'copy' | 'share' | 'txt' | 'json') {
    const request = active.current;
    if (!result || !request || request.signal.aborted) return;
    setNotice(null);
    try {
      if (action === 'copy') {
        await navigator.clipboard.writeText(result.text);
        if (!request.signal.aborted) setNotice('copied');
      } else if (action === 'share') await navigator.share({ text: result.text });
      else {
        const file = workoutResultFile(result, action);
        downloadFile(
          new Blob([file.content], { type: file.mimeType + ';charset=utf-8' }),
          file.name,
        );
      }
    } catch (error) {
      if (
        request.signal.aborted ||
        (action === 'share' && error instanceof Error && error.name === 'AbortError')
      )
        return;
      setNotice(action === 'copy' ? 'copyError' : action === 'share' ? 'shareError' : 'fileError');
    }
  }
  return (
    <div className="min-w-0 space-y-3">
      {!loading && !result && (
        <Button type="button" variant="outline" size="touch" onClick={() => void open()}>
          {t('open')}
        </Button>
      )}
      {loading && <p role="status">{t('loading')}</p>}
      {result && (
        <section aria-label={t('open')} className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
          <h2 className="font-semibold">{t('open')}</h2>
          <p className="text-sm text-muted-foreground">{t('hint')}</p>
          <pre className="max-h-72 select-text overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 font-sans text-sm [overflow-wrap:anywhere]">
            {result.text}
          </pre>
          <div className="flex flex-wrap gap-2">
            {(['copy', 'share', 'json', 'txt'] as const).map((action) =>
              action === 'share' && typeof navigator.share !== 'function' ? null : (
                <Button
                  key={action}
                  type="button"
                  variant={action === 'copy' ? 'default' : 'outline'}
                  size="touch"
                  onClick={() => void send(action)}
                >
                  {t(action)}
                </Button>
              ),
            )}
          </div>
        </section>
      )}
      {notice && (
        <p role={notice === 'copied' ? 'status' : 'alert'} className="text-sm">
          {t(notice)}
        </p>
      )}
      {(loading || result) && (
        <Button type="button" variant="outline" size="touch" onClick={close}>
          {t(loading ? 'cancel' : 'close')}
        </Button>
      )}
    </div>
  );
}
