import { getMessagesAsync } from '@ovranto/i18n/async';
import { resolveRequestLocale } from '@ovranto/i18n/request-locale';
import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';

/** Cookie is the explicit visitor preference; otherwise use browser language. */
export default getRequestConfig(async () => {
  const preference = (await cookies()).get('gym-locale')?.value;
  const acceptLanguage = (await headers()).get('accept-language');
  const locale = resolveRequestLocale(preference, acceptLanguage);
  return { locale, messages: await getMessagesAsync(locale) };
});
