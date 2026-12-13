import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { HistoryExportError, type ExportFormat } from '@ovranto/api-client/history-export';
import { downloadFile } from '@shared/lib/download-file';
import { Button } from '@shared/ui/button';
import { exportWorkoutHistory } from '../api/workout-history-export';

export function WorkoutHistoryExport({
  owner,
  onDenied,
}: {
  owner: string;
  onDenied: (code: 401 | 403 | 'owner') => void;
}) {
  const t = useTranslations('web.workoutList');
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<{ count: number; total: number } | null>(null);
  const [error, setError] = useState<'errorRateLimited' | 'exportError' | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), []);

  function cancel() {
    active.current?.abort();
    active.current = null;
    setProgress(null);
  }

  async function start(format: ExportFormat) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setError(null);
    setProgress({ count: 0, total: 0 });
    try {
      const file = await exportWorkoutHistory(owner, format, request.signal, (count, total) =>
        setProgress({ count, total }),
      );
      if (!request.signal.aborted)
        downloadFile(
          new Blob([file.content], { type: file.mimeType + ';charset=utf-8' }),
          file.name,
        );
    } catch (cause) {
      if (request.signal.aborted) return;
      const code = cause instanceof HistoryExportError ? cause.code : null;
      if (code === 401 || code === 403 || code === 'owner') {
        onDenied(code);
        return;
      }
      setError(code === 429 ? 'errorRateLimited' : 'exportError');
    } finally {
      if (!request.signal.aborted) {
        active.current = null;
        setProgress(null);
      }
    }
  }
  return (
    <section
      aria-labelledby="history-export"
      className="space-y-3 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="history-export" className="font-semibold">
          {t('exportTitle')}
        </h2>
        <div className="flex flex-wrap gap-2">
          {(['csv', 'json'] as const).map((format) => (
            <Button
              key={format}
              type="button"
              variant="outline"
              size="touch"
              disabled={!!progress}
              onClick={() => void start(format)}
            >
              {t('exportFile', { format: format.toUpperCase() })}
            </Button>
          ))}
          {progress && (
            <Button type="button" variant="outline" size="touch" onClick={cancel}>
              {t('exportCancel')}
            </Button>
          )}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{t('exportHint')}</p>
      {progress && (
        <p role="status" className="text-sm">
          {progress.total ? t('exportProgress', progress) : t('loading')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      )}
    </section>
  );
}
