// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getMessages, supportedLocales } from '@ovranto/i18n';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ErrorPage from '../src/app/error';
import { getTrainerCopy } from '../src/shared/i18n/copy';

describe('Trainer shared catalog and next-intl migration', () => {
  afterEach(cleanup);

  it.each(supportedLocales)('preserves every static workspace label in %s', (locale) => {
    const messages = getMessages(locale);
    const copy = getTrainerCopy(locale);
    expect(copy).toBe(messages.trainer.workspace);
    const t = createTranslator({
      locale,
      messages,
      namespace: 'trainer.workspace',
      onError: (error) => {
        throw error;
      },
    });
    for (const key of Object.keys(copy) as (keyof typeof copy)[]) {
      expect(t(key)).toBe(copy[key]);
    }
  });

  it.each(supportedLocales)('renders localized safe error recovery in %s', (locale) => {
    const copy = getTrainerCopy(locale);
    const reset = vi.fn();
    render(
      <NextIntlClientProvider locale={locale} messages={getMessages(locale)} timeZone="UTC">
        <ErrorPage error={new Error('private diagnostic')} reset={reset} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole('heading', { name: copy.unavailable })).toBeTruthy();
    expect(screen.queryByText('private diagnostic')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
