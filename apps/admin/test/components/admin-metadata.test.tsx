import { getMessages } from '@ovranto/i18n';
import { describe, expect, it, vi } from 'vitest';

import { generateMetadata } from '@/app/layout';

const locale = vi.hoisted(() => ({ current: 'uk' as 'uk' | 'en' }));

vi.mock('next/font/google', () => ({ Manrope: () => ({ variable: 'font' }) }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: 'title' | 'metadataDescription') =>
    getMessages(locale.current).admin[key],
}));

describe('Admin metadata', () => {
  it.each([
    ['uk', 'OVRANTO · Адміністративна консоль', 'Закрита адміністративна консоль OVRANTO.'],
    ['en', 'OVRANTO · Administration console', 'OVRANTO private administration console.'],
  ] as const)(
    'localizes %s while keeping indexing disabled',
    async (language, title, description) => {
      locale.current = language;
      expect(await generateMetadata()).toEqual({
        title,
        description,
        robots: { index: false, follow: false },
      });
    },
  );
});
