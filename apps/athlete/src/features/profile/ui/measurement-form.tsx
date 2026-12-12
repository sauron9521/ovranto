'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { Button } from '@shared/ui/button';
import {
  limits,
  metrics,
  measurementChanges,
  measurementDefaults,
  measurementSchema,
  type Measurement,
} from '../lib/measurements';
import type { MeasurementAction } from '../api/measurements';

const field =
  'block mt-1 h-11 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-base aria-invalid:border-destructive';

export function MeasurementForm({
  entry,
  busy,
  save,
  cancel,
}: {
  entry?: Measurement;
  busy: boolean;
  save: (action: MeasurementAction) => void;
  cancel: () => void;
}) {
  const t = useTranslations('web.measurements');
  const schema = measurementSchema({
    required: t('required'),
    date: t('badDate'),
    notes: t('badNotes'),
    invalid: (min, max) => t('invalid', { min, max }),
  });
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: measurementDefaults(entry),
  });
  return (
    <form
      className="space-y-4 rounded-xl border bg-card p-4"
      aria-labelledby="measurement-form-title"
      noValidate
      onSubmit={handleSubmit((values) => {
        const body = measurementChanges(values, entry);
        if (!Object.keys(body).length) {
          setError('root', { message: t('unchanged') });
          return;
        }
        save(entry ? { kind: 'edit', id: entry.id, body } : { kind: 'create', body });
      })}
    >
      <h2 id="measurement-form-title" tabIndex={-1} className="scroll-mt-24 text-lg font-semibold">
        {entry ? t('edit') : t('add')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('hint')}</p>
      <fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm font-medium sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor="measuredAt">{t('date')}</label>
          <input
            type="datetime-local"
            id="measuredAt"
            className={field}
            {...register('measuredAt')}
            aria-invalid={!!errors.measuredAt}
            aria-describedby={errors.measuredAt ? 'date-error' : undefined}
          />
          {errors.measuredAt && (
            <p role="alert" id="date-error" className="text-destructive">
              {errors.measuredAt.message}
            </p>
          )}
        </div>
        {metrics.map((key) => (
          <div key={key}>
            <label htmlFor={key}>
              {t(key)} ({t(limits[key][2])})
            </label>
            <input
              id={key}
              type="text"
              inputMode="decimal"
              className={field}
              {...register(key)}
              aria-invalid={!!errors[key]}
              aria-describedby={errors[key] ? key + '-error' : undefined}
              autoComplete="off"
            />
            {errors[key] && (
              <p id={key + '-error'} role="alert" className="text-destructive">
                {errors[key]?.message}
              </p>
            )}
          </div>
        ))}
        <div className="sm:col-span-2">
          <label htmlFor="measurement-notes">{t('notes')}</label>
          <textarea
            className={field + ' min-h-20 py-2'}
            id="measurement-notes"
            {...register('notes')}
            aria-invalid={!!errors.notes}
            aria-describedby={errors.notes ? 'notes-error' : undefined}
          />
          {errors.notes && (
            <p role="alert" id="notes-error">
              {errors.notes.message}
            </p>
          )}
        </div>
      </fieldset>
      {errors.root && <p role="alert">{errors.root.message}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="touch" disabled={busy}>
          {busy ? t('saving') : t('save')}
        </Button>
        <Button type="button" size="touch" variant="outline" disabled={busy} onClick={cancel}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}
