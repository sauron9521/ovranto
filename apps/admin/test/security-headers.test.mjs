import { expect, test } from 'vitest';
import config from '../next.config.ts';

test('security headers cover every path without overriding cache or transport policy', async () => {
  const rules = await config.headers?.();
  const baseline = rules?.find((rule) => rule.source === '/(.*)');
  expect(config.poweredByHeader).toBe(false);
  const headers = Object.fromEntries(
    (baseline?.headers ?? []).map(({ key, value }) => [key.toLowerCase(), value]),
  );
  expect(Object.keys(headers)).toHaveLength(baseline?.headers.length ?? 0);
  expect(headers).toMatchObject({
    'content-security-policy': "frame-ancestors 'none'",
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  });
  expect(headers).not.toHaveProperty('cache-control');
  expect(headers).not.toHaveProperty('strict-transport-security');
});

test('sensitive Admin pages retain their private cache rule', async () => {
  const rules = await config.headers();
  for (const source of ['/users', '/users/:id', '/notifications', '/trainer-applications']) {
    expect(rules.find((rule) => rule.source === source)?.headers).toContainEqual({
      key: 'Cache-Control',
      value: 'private, no-store, max-age=0',
    });
  }
});

test('private Next.js build artifacts stay in the default non-public output directory', () => {
  // GHSA-rq6j-fh97-5944: custom public build output can expose private artifacts.
  expect(config.distDir ?? '.next').toBe('.next');
});
