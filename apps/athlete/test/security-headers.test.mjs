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
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  });
  expect(headers).not.toHaveProperty('cache-control');
  expect(headers).not.toHaveProperty('strict-transport-security');
});
