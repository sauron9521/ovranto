import { describe, expect, it } from 'vitest';

import {
  ADMIN_SESSION_CLEAR_COOKIE,
  isAdminBrowserCrossOriginWrite,
  readAdminBrowserCookie,
} from '../policies/admin-browser-cookie.policy.js';

const origin = 'https://admin.example.test';
const token = 'a'.repeat(43);
const other = 'b'.repeat(43);
type BrowserRequest = Parameters<typeof readAdminBrowserCookie>[0];

describe('Admin browser cookie compatibility', () => {
  it.each<[string, BrowserRequest, boolean]>([
    ['safe GET', { method: 'GET', headers: { origin: 'https://foreign.test' } }, false],
    ['safe HEAD', { method: 'HEAD', headers: { 'sec-fetch-site': 'cross-site' } }, false],
    ['safe OPTIONS', { method: 'OPTIONS', headers: { 'sec-fetch-site': 'cross-site' } }, false],
    ['non-browser POST', { method: 'POST', headers: {} }, false],
    [
      'same-origin metadata',
      { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } },
      false,
    ],
    ['direct navigation', { method: 'POST', headers: { 'sec-fetch-site': 'none' } }, false],
    [
      'trusted Admin origin',
      { method: 'POST', headers: { origin, 'sec-fetch-site': 'same-site' } },
      false,
    ],
    ['foreign origin', { method: 'POST', headers: { origin: 'https://foreign.test' } }, true],
    [
      'cross-site without Origin',
      { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } },
      true,
    ],
    [
      'same-site without Origin',
      { method: 'POST', headers: { 'sec-fetch-site': 'same-site' } },
      true,
    ],
    ['null origin', { method: 'POST', headers: { origin: 'null' } }, true],
    [
      'repeated foreign Origin',
      { method: 'POST', headers: { origin: [origin, 'https://foreign.test'] } },
      true,
    ],
    [
      'same host',
      { method: 'POST', headers: { origin: 'https://api.example.test', host: 'API.EXAMPLE.TEST' } },
      false,
    ],
    [
      'default HTTPS port',
      {
        method: 'POST',
        headers: { origin: 'https://api.example.test', host: 'api.example.test:443' },
      },
      false,
    ],
    [
      'default HTTP port',
      {
        method: 'POST',
        headers: { origin: 'http://api.example.test', host: 'api.example.test:80' },
      },
      false,
    ],
    [
      'foreign port',
      {
        method: 'POST',
        headers: { origin: 'https://api.example.test', host: 'api.example.test:444' },
      },
      true,
    ],
    [
      'HTTP/2 authority precedence',
      {
        method: 'POST',
        headers: {
          origin: 'https://api.example.test',
          host: 'api.example.test',
          ':authority': 'other.test',
        },
      },
      true,
    ],
    [
      'WebSocket upgrade',
      { method: 'GET', headers: { upgrade: 'WebSocket', 'sec-fetch-site': 'cross-site' } },
      true,
    ],
  ])('preserves the transport decision: %s', (_name, request, blocked) => {
    expect(isAdminBrowserCrossOriginWrite(request, origin)).toBe(blocked);
    expect(
      readAdminBrowserCookie(
        { ...request, headers: { ...request.headers, cookie: `__Host-admin-sid=${token}` } },
        origin,
      ),
    ).toBe(blocked ? undefined : token);
  });

  it.each<[string, string | undefined]>([
    [`__Host-sid=${other}`, undefined],
    [`__Host-sid=${other}; __Host-admin-sid=${token}`, token],
    [`__Host-admin-sid=${token}; __Host-admin-sid=${other}`, token],
    [`__Host-admin-sid=invalid; __Host-admin-sid=${token}`, undefined],
    [` __Host-admin-sid\t=\t${token} `, token],
    [`__Host-admin-sid="${token}"`, token],
    [`__Host-admin-sid=%61${token.slice(1)}`, token],
    ['__Host-admin-sid=%ZZ', undefined],
    [`\u00a0__Host-admin-sid=${token}`, undefined],
    [`__Host-admin-sid=\u00a0${token}`, undefined],
    [`__Host-admin-sid=${token}=`, undefined],
    [`__Host-admin-sid-extra=${token}`, undefined],
    ['__Host-admin-sid=', undefined],
  ])('preserves legacy cookie parsing for %s', (cookie, expected) => {
    expect(readAdminBrowserCookie({ method: 'GET', headers: { cookie } }, origin)).toBe(expected);
  });

  it('clears only the existing secure host-only Admin cookie with legacy attributes', () => {
    expect(ADMIN_SESSION_CLEAR_COOKIE).toBe(
      '__Host-admin-sid=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
    );
  });
});
