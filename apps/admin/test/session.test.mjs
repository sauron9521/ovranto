import assert from 'node:assert/strict';
import { test } from 'vitest';

import { readAdminSession } from '../src/shared/api/admin-session.ts';

const endpoint = 'http://127.0.0.1:3001';

function reply(status, user) {
  return async () => new Response(JSON.stringify(user), { status });
}

test('private dashboard requires a real cookie and healthy upstream', async () => {
  const missing = await readAdminSession('', endpoint);
  assert.deepEqual(missing, { kind: 'unauthenticated' });

  const unreachable = await readAdminSession('sid=test', undefined, reply(500));
  assert.deepEqual(unreachable, { kind: 'unavailable' });

  const untrusted = await readAdminSession('sid=test', 'http://user:pwd@host', reply(200));
  assert.deepEqual(untrusted, { kind: 'unavailable' });
});

test('only the ADMIN principal may see the administration shell', async () => {
  const adminUser = { id: 'admin-id', role: 'ADMIN' };
  const admin = await readAdminSession('sid=test', endpoint, reply(200, adminUser));
  assert.deepEqual(admin, { kind: 'admin', id: 'admin-id' });

  const athleteUser = { id: 'athlete-id', role: 'ATHLETE' };
  const athlete = await readAdminSession('sid=test', endpoint, reply(200, athleteUser));
  assert.deepEqual(athlete, { kind: 'forbidden' });

  const unsigned = await readAdminSession('sid=test', endpoint, reply(401));
  assert.deepEqual(unsigned, { kind: 'unauthenticated' });

  const forbidden = await readAdminSession('sid=test', endpoint, reply(403));
  assert.deepEqual(forbidden, { kind: 'forbidden' });
});

test('admin verification only forwards the cookie to an uncached fixed endpoint', async () => {
  let requestedUrl;
  let requestOptions;

  const send = async (url, options) => {
    requestedUrl = url;
    requestOptions = options;
    return new Response(JSON.stringify({ id: 'admin-id', role: 'ADMIN' }), { status: 200 });
  };

  const session = await readAdminSession('sid=private', endpoint, send);
  assert.deepEqual(session, { kind: 'admin', id: 'admin-id' });
  assert.equal(requestedUrl, endpoint + '/v1/auth/admin-session');
  assert.equal(requestOptions.headers.cookie, 'sid=private');
  assert.equal(requestOptions.cache, 'no-store');
  assert.equal(requestOptions.redirect, 'error');
});

test('admin verification refuses redirects, empty user IDs and unexpected API paths', async () => {
  const invalidUser = { id: '', role: 'ADMIN' };
  const invalid = await readAdminSession('sid=test', endpoint, reply(200, invalidUser));
  assert.deepEqual(invalid, { kind: 'unavailable' });

  const redirected = await readAdminSession('sid=test', endpoint, reply(302));
  assert.deepEqual(redirected, { kind: 'unavailable' });

  const invalidUrl = await readAdminSession('sid=test', endpoint + '/other', reply(200));
  assert.deepEqual(invalidUrl, { kind: 'unavailable' });
});

test('uses the same cookie and timeout on the legacy session verification', async () => {
  const calls = [];
  const result = await readAdminSession('sid=opaque', endpoint, async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) {
      return Response.json({ message: 'Cannot GET /v1/auth/admin-session' }, { status: 404 });
    }
    return Response.json({ id: 'admin-id', role: 'ADMIN' });
  });
  assert.deepEqual(result, { kind: 'admin', id: 'admin-id' });
  assert.deepEqual(
    calls.map(({ url }) => url),
    [endpoint + '/v1/auth/admin-session', endpoint + '/auth/admin-session'],
  );
  assert.deepEqual(calls[0].options, calls[1].options);
  assert.equal(calls[1].options.headers.cookie, 'sid=opaque');
  assert.equal(calls[1].options.cache, 'no-store');
  assert.equal(calls[1].options.redirect, 'error');
});

test('a previously accepted Admin cookie must not retain access after session revocation', async () => {
  const cookie = '__Host-admin-sid=opaque';
  let calls = 0;
  const send = async () => {
    calls += 1;
    return calls === 1
      ? Response.json({ id: 'admin-id', role: 'ADMIN' })
      : new Response(null, { status: 401 });
  };
  assert.equal((await readAdminSession(cookie, endpoint, send)).kind, 'admin');
  assert.deepEqual(await readAdminSession(cookie, endpoint, send), { kind: 'unauthenticated' });
  assert.equal(calls, 2);
});
