import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

import { getAdminApiOrigin, readConfiguredApiOrigin } from './src/shared/api/upstream.mjs';

const securityHeaders = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // Local browser diagnostics only. No reporting endpoint is registered.
  {
    key: 'Content-Security-Policy-Report-Only',
    value:
      "default-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; img-src 'self' data: blob:; font-src 'self' data:; report-to admin-local",
  },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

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
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/(.*)', headers: securityHeaders },
      ...['/users', '/users/:id', '/notifications', '/trainer-applications'].map((source) => ({
        source,
        headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }],
      })),
    ];
  },
  transpilePackages: ['@ovranto/api-client', '@ovranto/i18n', '@ovranto/ui-web'],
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
