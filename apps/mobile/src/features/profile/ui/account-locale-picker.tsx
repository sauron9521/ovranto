import { writeCompatibleApiRoute } from '@ovranto/api-client';
import { useEffect, useRef, useState } from 'react';
import type { Locale } from '@ovranto/i18n';
import { useIntl } from 'react-intl';

import { useAuth } from '@/features/auth';
import { LocalePicker } from '@/shared/i18n/locale-picker';
import { useLocaleSelection } from '@/shared/i18n/locale-provider';

/** Commit signed-in preference to the API before changing the local selection. */
export function AccountLocalePicker() {
  const { account, getScopedApi } = useAuth();
  const { locale, setLocale } = useLocaleSelection();
  const intl = useIntl();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const inFlight = useRef(false);
  const accountId = account?.id;
  const currentOwner = useRef(accountId);

  useEffect(() => {
    currentOwner.current = accountId;
    return () => {
      currentOwner.current = undefined;
    };
  }, [accountId]);

  async function choose(next: Locale) {
    if (next === locale || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(false);
    try {
      if (accountId) {
        const isCurrent = () => currentOwner.current === accountId;
        const api = getScopedApi(isCurrent);
        if (!api) throw new Error('API unavailable');
        const result = await writeCompatibleApiRoute(
          'PATCH',
          '/users/me/preferences',
          (uri) => api.PATCH(uri, { body: { preferredLocale: next } }),
          isCurrent,
        );
        if (
          !isCurrent() ||
          result.response.status !== 200 ||
          result.data?.preferredLocale !== next
        ) {
          throw new Error('Locale preference not confirmed');
        }
      }
      setLocale(next);
    } catch {
      setError(true);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <LocalePicker
      disabled={pending}
      error={error ? intl.formatMessage({ id: 'common.languageUpdateError' }) : null}
      onSelect={(next) => void choose(next)}
    />
  );
}
