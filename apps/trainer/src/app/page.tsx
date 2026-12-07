import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

export default async function HomePage() {
  const t = await getTranslations('trainer.workspace');

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <p className="text-sm font-bold tracking-[0.1em] text-primary uppercase">
          {t('pageEyebrow')}
        </p>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          {t('pageTitle')}
        </h1>
        <p className="max-w-2xl text-base leading-7 text-muted-foreground">
          {t('pageDescription')}
        </p>
      </div>
      <section
        aria-label={t('status')}
        className="max-w-3xl rounded-2xl border border-border bg-card p-7"
      >
        <h2 className="text-xl font-semibold">{t('status')}</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{t('statusDescription')}</p>
        <Link
          href="/login"
          className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-primary px-5 font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t('loginLink')}
        </Link>
      </section>
    </div>
  );
}
