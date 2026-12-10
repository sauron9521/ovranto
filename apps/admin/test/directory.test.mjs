import assert from 'node:assert/strict';
import { test } from 'vitest';

import {
  parseDirectoryFilters,
  directoryDetailHref,
  directoryPageHref,
  readAdminDirectory,
} from '../src/shared/api/admin-directory.ts';

const endpoint = 'http://127.0.0.1:3001';
const filters = { page: 2, search: 'exa', role: 'TRAINER' };
const uuid = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const row = {
  id: uuid,
  email: 'trainer@example.test',
  role: 'TRAINER',
  status: 'ACTIVE',
  createdAt: '2026-11-22T01:00:00.000Z',
};
const payload = {
  data: [row],
  meta: { total: 21, skip: 20, take: 20, totalPages: 2 },
};
const respond =
  (status, body = payload) =>
  async () =>
    new Response(JSON.stringify(body), { status });

test('directory query accepts strict bounded filters and preserves them in pagination links', () => {
  assert.deepEqual(parseDirectoryFilters({}), {
    kind: 'valid',
    filters: { page: 1, search: '', role: '' },
  });
  assert.deepEqual(parseDirectoryFilters({ page: '2', search: '  exa  ', role: 'TRAINER' }), {
    kind: 'valid',
    filters,
  });
  assert.equal(directoryPageHref(filters, 1), '/users?search=exa&role=TRAINER');
  assert.equal(directoryPageHref(filters, 3), '/users?search=exa&role=TRAINER&page=3');
  assert.equal(directoryPageHref({ page: 1, search: '', role: '' }, 1), '/users');
  for (const query of [
    { page: '0' },
    { page: '10001' },
    { page: 'NaN' },
    { page: ['1', '2'] },
    { search: 'a' },
    { search: 'a'.repeat(101) },
    { role: 'SUPERADMIN' },
    { role: ['TRAINER'] },
    { status: 'DELETED' },
    { status: ['ACTIVE', 'SUSPENDED'] },
    { createdFrom: '2026-02-29' },
    { createdFrom: '2026-11-31' },
    { createdFrom: '0000-01-01' },
    { createdTo: ['2026-12-01'] },
    { createdTo: '2026-01-01T00:00:00Z' },
    { createdFrom: '2026-11-22', createdTo: '2026-11-21' },
    { search: 'valid', deletedAt: 'any' },
  ]) {
    assert.deepEqual(parseDirectoryFilters(query), { kind: 'invalid' });
  }
});

test('validates inclusive date filters and forwards UTC day boundaries to the existing query', async () => {
  const dates = { createdFrom: '2024-02-29', createdTo: '2024-02-29' };
  const selected = { ...filters, status: 'SUSPENDED', ...dates };
  assert.deepEqual(parseDirectoryFilters({ ...selected, page: '2' }), {
    kind: 'valid',
    filters: selected,
  });
  assert.deepEqual(
    parseDirectoryFilters({ status: '', createdFrom: '', createdTo: '' }),
    parseDirectoryFilters({}),
  );
  assert.equal(parseDirectoryFilters({ createdTo: '2026-11-21' }).kind, 'valid');
  assert.equal(
    directoryPageHref(selected, 3),
    '/users?search=exa&role=TRAINER&status=SUSPENDED&createdFrom=2024-02-29&createdTo=2024-02-29&page=3',
  );
  let query;
  const result = await readAdminDirectory('sid=secret', selected, endpoint, async (url) => {
    query = Object.fromEntries(new URL(url).searchParams);
    return new Response(JSON.stringify({ ...payload, data: [] }), { status: 200 });
  });
  assert.equal(result.kind, 'ready');
  assert.deepEqual(query, {
    ...selected,
    page: '2',
    limit: '20',
    createdFrom: '2024-02-29T00:00:00.000Z',
    createdTo: '2024-02-29T23:59:59.999Z',
  });
});

test('account detail links carry only directory filters and page', () => {
  const selected = { ...filters, status: 'SUSPENDED', createdFrom: '2026-11-01' };
  assert.equal(
    directoryDetailHref(uuid, selected),
    '/users/' + uuid + '?search=exa&role=TRAINER&status=SUSPENDED&createdFrom=2026-11-01&page=2',
  );
  assert.equal(directoryDetailHref(uuid, { page: 1, search: '', role: '' }), '/users/' + uuid);
});

test('operator directory sends credentials to fixed trusted internal API only, never caches', async () => {
  let seenUrl;
  let options;
  const result = await readAdminDirectory('sid=secret', filters, endpoint, async (url, init) => {
    seenUrl = url;
    options = init;
    return new Response(JSON.stringify(payload), { status: 200 });
  });

  assert.deepEqual(result, { kind: 'ready', ...payload });
  assert.equal(seenUrl, endpoint + '/v1/admin/users?page=2&limit=20&search=exa&role=TRAINER');
  assert.equal(options.headers.cookie, 'sid=secret');
  assert.equal(options.headers.accept, 'application/json');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.redirect, 'error');
  assert.equal(options.signal instanceof AbortSignal, true);
});

test('accepts persisted SUSPENDED as a public operator-only account status', async () => {
  const suspended = { ...payload, data: [{ ...row, status: 'SUSPENDED' }] };
  assert.deepEqual(
    await readAdminDirectory('sid=foo', filters, endpoint, respond(200, suspended)),
    { kind: 'ready', ...suspended },
  );
});

test('fails closed when a directory row cannot link to a valid account detail', async () => {
  const malformed = { ...payload, data: [{ ...row, id: '-'.repeat(36) }] };
  assert.deepEqual(
    await readAdminDirectory('sid=foo', filters, endpoint, respond(200, malformed)),
    { kind: 'unavailable' },
  );
});

test('401, 403, missing cookies, invalid upstream and upstream failures all fail closed', async () => {
  assert.deepEqual(await readAdminDirectory('', filters, endpoint, respond(200)), {
    kind: 'unauthenticated',
  });
  assert.deepEqual(await readAdminDirectory('sid=foo', filters, endpoint, respond(401)), {
    kind: 'unauthenticated',
  });
  assert.deepEqual(await readAdminDirectory('sid=foo', filters, endpoint, respond(403)), {
    kind: 'forbidden',
  });
  for (const status of [302, 404, 429, 500]) {
    assert.deepEqual(await readAdminDirectory('sid=foo', filters, endpoint, respond(status)), {
      kind: 'unavailable',
    });
  }
  for (const config of [
    '',
    'https://evil:secret@example.test',
    'https://example.test/other',
    'file:///etc/passwd',
  ]) {
    let calls = 0;
    assert.deepEqual(
      await readAdminDirectory('sid=foo', filters, config, async () => {
        calls += 1;
        return new Response(JSON.stringify(payload), { status: 200 });
      }),
      { kind: 'unavailable' },
    );
    assert.equal(calls, 0);
  }
  assert.deepEqual(
    await readAdminDirectory('sid=foo', filters, endpoint, async () => {
      throw new Error('Private connection string');
    }),
    { kind: 'unavailable' },
  );
});

test('unexpected account fields or meta cause fail closed with no PII exposed', async () => {
  for (const body of [
    { ...payload, data: [{ ...row, passwordHash: 'secret' }] },
    { ...payload, data: [{ ...row, deletedAt: null }] },
    { ...payload, data: [{ ...row, status: 'BANNED' }] },
    { ...payload, data: [{ ...row, email: null }] },
    { ...payload, data: [{ ...row, id: 'not-uuid' }] },
    { ...payload, data: [{ ...row, createdAt: 'not-a-date' }] },
    { ...payload, meta: { ...payload.meta, take: 999 } },
    { ...payload, meta: { ...payload.meta, skip: 0 } },
    { ...payload, meta: { ...payload.meta, totalPages: 9 } },
    { ...payload, meta: { ...payload.meta, internal: 'secret' } },
    { ...payload, data: [...Array(21)].map(() => row) },
    { data: [], meta: payload.meta, credentials: 'secret' },
  ]) {
    assert.deepEqual(await readAdminDirectory('sid=foo', filters, endpoint, respond(200, body)), {
      kind: 'unavailable',
    });
  }
  assert.deepEqual(
    await readAdminDirectory(
      'sid=foo',
      filters,
      endpoint,
      async () => new Response('invalid json', { status: 200 }),
    ),
    { kind: 'unavailable' },
  );
});

test('falling back on an older API preserves filters and the trusted cookie request', async () => {
  const calls = [];
  const result = await readAdminDirectory(
    'sid=opaque',
    filters,
    endpoint,
    async (input, options) => {
      const url = new URL(input);
      calls.push({ url, options });
      if (url.pathname.startsWith('/v1/')) {
        return Response.json(
          { message: 'Cannot GET ' + url.pathname + url.search },
          { status: 404 },
        );
      }
      return Response.json(payload);
    },
  );
  assert.equal(result.kind, 'ready');
  assert.deepEqual(
    calls.map(({ url }) => url.pathname),
    ['/v1/admin/users', '/admin/users'],
  );
  assert.equal(calls[0].url.search, calls[1].url.search);
  assert.equal(calls[0].url.origin, calls[1].url.origin);
  assert.deepEqual(calls[0].options, calls[1].options);
  assert.equal(calls[1].options.headers.cookie, 'sid=opaque');
  assert.equal(calls[1].options.cache, 'no-store');
  assert.equal(calls[1].options.redirect, 'error');
});
