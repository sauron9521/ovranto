import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

import { getTrainerApiOrigin, readConfiguredApiOrigin } from './src/shared/api/upstream.mjs';

// Transitional build-only alias; keep exact 'true' semantics for existing callers.
const standalone = process.env.OVRANTO_TRAINER_STANDALONE;
const legacyStandalone = process.env.GYM_TRAINER_STANDALONE;
if (standalone !== undefined && legacyStandalone !== undefined && standalone !== legacyStandalone) {
  throw new Error('OVRANTO_TRAINER_STANDALONE and GYM_TRAINER_STANDALONE disagree');
}

const nextConfig: NextConfig = {
  ...((standalone ?? legacyStandalone) === 'true'
    ? {
        output: 'standalone',
        outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
      }
    : {}),
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@ovranto/api-client', '@ovranto/domain', '@ovranto/i18n', '@ovranto/ui-web'],
  async rewrites() {
    return [
      {
        source: '/backend/:path*',
        destination: getTrainerApiOrigin(readConfiguredApiOrigin()) + '/:path*',
      },
    ];
  },
};

export default createNextIntlPlugin('./src/i18n/request.ts')(nextConfig);
