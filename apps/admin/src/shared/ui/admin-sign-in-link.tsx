import { Button } from '@ovranto/ui-web';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

export function AdminSignInLink() {
  const t = useTranslations('auth');
  return (
    <Button asChild size="touch">
      <Link href="/sign-in" prefetch={false}>
        {t('signIn')}
      </Link>
    </Button>
  );
}
