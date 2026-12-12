import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

import { getApiUpstreamOrigin, readConfiguredApiOrigin } from './src/shared/api/upstream.mjs';

const securityHeaders = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

// Transitional build-only alias; keep exact 'true' semantics for existing callers.
const standalone = process.env.OVRANTO_ATHLETE_STANDALONE;
const legacyStandalone = process.env.GYM_WEB_STANDALONE;
if (standalone !== undefined && legacyStandalone !== undefined && standalone !== legacyStandalone) {
  throw new Error('OVRANTO_ATHLETE_STANDALONE and GYM_WEB_STANDALONE disagree');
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
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }];
  },
  transpilePackages: ['@ovranto/api-client', '@ovranto/domain', '@ovranto/i18n', '@ovranto/ui-web'],
  async rewrites() {
    // Session cookies are scoped to the web origin, even with a separate API host.
    return [
      {
        source: '/backend/:path*',
        destination: getApiUpstreamOrigin(readConfiguredApiOrigin()) + '/:path*',
      },
    ];
  },
};

export default createNextIntlPlugin('./src/i18n/request.ts')(nextConfig);
