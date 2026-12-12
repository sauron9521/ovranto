import { useLocale, useTranslations } from 'next-intl';
import { chartPoints, type Trend, utcDay } from '../lib/measurements';

export function MeasurementChart({ trend }: { trend: Trend }) {
  const t = useTranslations('web.measurements');
  const locale = useLocale();
  const points = chartPoints(trend);
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const unit = t(trend.unit);
  const value = (n: number) => format.format(n) + ' ' + unit;
  const delta = trend.changes[trend.range]?.delta;
  const readings = points.map((item) => item.value);
  const high = Math.max(...readings);
  const low = Math.min(...readings);
  const firstDay = utcDay(trend.asOf) - parseInt(trend.range, 10) + 1;
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="text-sm text-muted-foreground">{t('latest')}</dt>
          <dd className="text-xl font-semibold tabular-nums">
            {trend.latest ? value(trend.latest.value) : '—'}
          </dd>
          {trend.latest && (
            <dd className="text-sm">
              {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
                new Date(trend.latest.measuredAt),
              )}
            </dd>
          )}
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">
            {t('change', { period: t(trend.range) })}
          </dt>
          <dd className="text-xl font-semibold tabular-nums">
            {delta == null
              ? '—'
              : (delta > 0 ? '+' : '') +
                format.format(delta) +
                ' ' +
                (trend.unit === '%' ? t('points') : unit)}
          </dd>
        </div>
      </dl>
      {points.length === 0 ? (
        <p role="status">{t('noPoints')}</p>
      ) : (
        <>
          <figure className="space-y-2">
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
              <div
                aria-hidden="true"
                className="flex h-[85%] flex-col justify-between text-xs tabular-nums text-muted-foreground"
              >
                {high !== low ? (
                  <>
                    <span>{format.format(high)}</span>
                    <span>{format.format(low)}</span>
                  </>
                ) : (
                  <span className="my-auto">{format.format(low)}</span>
                )}
              </div>
              <svg
                role="img"
                aria-label={t('chart', { metric: t(trend.metric), period: t(trend.range) })}
                viewBox="0 0 320 120"
                className="w-full text-primary"
              >
                {[10, 60, 110].map((y) => (
                  <line
                    key={y}
                    x1="8"
                    x2="312"
                    y1={y}
                    y2={y}
                    stroke="currentColor"
                    opacity="0.15"
                  />
                ))}
                <polyline
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  points={points.map(({ x, y }) => x + ',' + y).join(' ')}
                />
                {points.map((point) => (
                  <circle
                    key={point.measuredAt}
                    cx={point.x}
                    cy={point.y}
                    r={points.length > 40 ? 1.6 : 3}
                    fill="currentColor"
                  >
                    <title>
                      {date.format(new Date(point.measuredAt))} · {value(point.value)}
                    </title>
                  </circle>
                ))}
              </svg>
              <div className="col-start-2 flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
                <span>{date.format(firstDay * 86400000)}</span>
                <span>{date.format(new Date(trend.asOf))}</span>
              </div>
            </div>
            <figcaption className="text-sm text-muted-foreground">{t('chartHint')}</figcaption>
          </figure>
          <details>
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">
              {t('values')}
            </summary>
            <ul className="divide-y">
              {points.map((point) => (
                <li className="flex justify-between gap-2 py-2 text-sm" key={point.measuredAt}>
                  <time dateTime={point.measuredAt}>{date.format(new Date(point.measuredAt))}</time>
                  <span>{value(point.value)}</span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
