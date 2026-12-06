import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

import { getAdminApiOrigin, readConfiguredApiOrigin } from './src/shared/api/upstream.mjs';

// Transitional build-only alias; keep exact 'true' semantics for existing callers.
const standalone = process.env.OVRANTO_ADMIN_STANDALONE;
const legacyStandalone = process.env.GYM_ADMIN_STANDALONE;
if (standalone !== undefined && legacyStandalone !== undefined && standalone !== legacyStandalone) {
  throw new Error('OVRANTO_ADMIN_STANDALONE and GYM_ADMIN_STANDALONE disagree');
}

const nextConfig: NextConfig = {
  ...((standalone ?? legacyStandalone) === 'true'
    ? {
        output: 'standalone',
        outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
      }
    : {}),
  reactStrictMode: true,
  transpilePackages: ['@ovranto/api-client', '@ovranto/i18n', '@ovranto/ui-web'],
  async headers() {
    return ['/users', '/users/:id', '/notifications', '/trainer-applications'].map((source) => ({
      source,
      headers: [
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      ],
    }));
  },
  async rewrites() {
    return [
      {
        source: '/backend/:path*',
        destination: getAdminApiOrigin(readConfiguredApiOrigin()) + '/:path*',
      },
    ];
  },
};

export default createNextIntlPlugin('./src/i18n/request.ts')(nextConfig);
