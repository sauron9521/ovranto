import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

export default async function NotFound() {
  const t = await getTranslations('trainer.workspace');

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold">{t('notFound')}</h1>
      <Link
        href="/"
        className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t('returnHome')}
      </Link>
    </div>
  );
}
