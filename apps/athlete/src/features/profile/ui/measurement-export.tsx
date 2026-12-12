import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@shared/ui/button';
import { exportMeasurements } from '../api/measurement-export';
import { MeasurementError } from '../api/measurements';
import type { ExportFormat } from '../lib/measurement-export';

function download(blob: Blob, format: ExportFormat) {
  const link = document.createElement('a');
  link.download = 'ovranto-measurements-' + new Date().toISOString().slice(0, 10) + '.' + format;
  link.href = URL.createObjectURL(blob);
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  }
}

export function MeasurementExport({
  owner,
  onDenied,
}: {
  owner: string;
  onDenied: (error: MeasurementError) => void;
}) {
  const t = useTranslations('web.measurements');
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<{ count: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => active.current?.abort(), []);

  function cancel() {
    active.current?.abort();
    active.current = null;
    setProgress(null);
  }

  async function start(format: ExportFormat) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setProgress({ count: 0, total: 0 });
    setError(null);
    try {
      const file = await exportMeasurements(owner, format, request.signal, (count, total) =>
        setProgress({ count, total }),
      );
      if (!request.signal.aborted) download(file, format);
    } catch (cause) {
      if (request.signal.aborted) return;
      if (cause instanceof MeasurementError) {
        if (cause.changed || cause.status === 401 || cause.status === 403) {
          onDenied(cause);
          return;
        }
        if (cause.status === 429) {
          setError(t('rate'));
          return;
        }
      }
      setError(t('exportError'));
    } finally {
      if (!request.signal.aborted) {
        active.current = null;
        setProgress(null);
      }
    }
  }

  return (
    <div role="group" aria-label={t('exportTitle')} className="space-y-2">
      <p className="text-sm text-muted-foreground">{t('exportHint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        {(['csv', 'json'] as const).map((format) => (
          <Button
            key={format}
            variant="outline"
            size="touch"
            disabled={!!progress}
            onClick={() => void start(format)}
          >
            {t('exportFile', { format: format.toUpperCase() })}
          </Button>
        ))}
        {progress && (
          <Button variant="outline" size="touch" onClick={cancel}>
            {t('cancel')}
          </Button>
        )}
      </div>
      {progress && (
        <p role="status" className="text-sm">
          {progress.total ? t('exportProgress', progress) : t('loading')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
