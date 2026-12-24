import assert from 'node:assert/strict';
import { test } from 'vitest';

import { requestDeletionStatus } from '../src/features/app-settings/api/deletion-server.ts';

const upstream = 'https://api.test';
const cookie = '__Host-sid=opaque';
const account = { id: 'a', email: 'a@example.test', role: 'ATHLETE' };
const receipt = {
  id: 'f0481c71-45b5-4a5f-9ed4-903465661af2',
  status: 'REQUESTED',
  requestedAt: '2026-12-24T10:00:00.000Z',
};
const submission = {
  kind: 'submit',
  password: ' fixture password ',
  confirmed: true,
  origin: 'https://athlete.test',
};

function transport(result, owner = account) {
  const calls = [];
  const send = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/users/me')) return Response.json(owner);
    if (result instanceof Error) throw result;
    return result;
  };
  return { send, calls };
}

test('uses the same incoming cookie snapshot and only the versioned POST with no retries', async () => {
  const { send, calls } = transport(Response.json({ request: receipt }));
  assert.deepEqual(await requestDeletionStatus(cookie, 'a', submission, upstream, send), {
    kind: 'ready',
    request: receipt,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, upstream + '/v1/users/me');
  assert.equal(calls[1].url, upstream + '/v1/users/me/account-deletion-request');
  assert.equal(calls[1].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    confirm: true,
    password: submission.password,
  });
  assert.equal(calls[1].init.headers.origin, submission.origin);
  for (const call of calls) {
    assert.equal(call.init.headers.cookie, cookie);
    assert.equal(call.init.cache, 'no-store');
    assert.equal(call.init.redirect, 'error');
  }
});

test('rejects stale owner before forwarding any sensitive POST', async () => {
  const { send, calls } = transport(Response.json({ request: receipt }), { ...account, id: 'b' });
  assert.deepEqual(await requestDeletionStatus(cookie, 'a', submission, upstream, send), {
    kind: 'scopeChanged',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.body, undefined);
});

test('invalid confirmation or missing origin never reaches the backend', async () => {
  for (const operation of [
    { ...submission, confirmed: false },
    { ...submission, password: ' ' },
    { ...submission, origin: '' },
    { ...submission, origin: 'https://athlete.test/other' },
  ]) {
    const { send, calls } = transport(Response.json({ request: receipt }));
    assert.deepEqual(await requestDeletionStatus(cookie, 'a', operation, upstream, send), {
      kind: 'forbidden',
    });
    assert.equal(calls.length, 0);
  }
});

test('interprets uncertain and rejected writes without leaking response details or fallback', async () => {
  for (const [result, kind] of [
    [new Error('lost response'), 'unavailable'],
    [new Response('sensitive backend text', { status: 404 }), 'unavailable'],
    [new Response('unsafe detail', { status: 403 }), 'forbidden'],
    [new Response(null, { status: 429 }), 'rateLimited'],
    [new Response(null, { status: 401 }), 'unauthenticated'],
    [Response.json({ request: null }), 'unavailable'],
    [Response.json({ request: { ...receipt, private: 'secret' } }), 'unavailable'],
  ]) {
    const { send, calls } = transport(result);
    assert.deepEqual(await requestDeletionStatus(cookie, 'a', submission, upstream, send), {
      kind,
    });
    assert.equal(calls.length, 2);
  }
});

test('reconciliation is an uncached GET and exposes only validated receipt or null', async () => {
  const { send, calls } = transport(Response.json({ request: null }));
  assert.deepEqual(await requestDeletionStatus(cookie, 'a', { kind: 'read' }, upstream, send), {
    kind: 'ready',
    request: null,
  });
  assert.equal(calls[1].init.method, 'GET');
  assert.equal(calls[1].init.body, undefined);
  assert.equal(calls[1].init.headers.origin, undefined);
});
