import { describe, expect, it, vi } from 'vitest';
import {
  classifyHttpFailure,
  parseRetryAfterSeconds,
  postCompatibleApiRoute,
  postCompatibleFetchRoute,
  readCompatibleApiRoute,
  readCompatibleFetchRoute,
  writeCompatibleApiRoute,
  writeCompatibleFetchRoute,
} from '../src/errors';

describe('stable API failure categories', () => {
  it.each([
    [null, 'network'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [409, 'conflict'],
    [400, 'validation'],
    [422, 'validation'],
    [429, 'throttled'],
    [500, 'server'],
    [503, 'server'],
    [418, 'unknown'],
    [204, 'unknown'],
    [599, 'server'],
    [600, 'unknown'],
    [0, 'unknown'],
    [-1, 'unknown'],
    [NaN, 'unknown'],
    [Infinity, 'unknown'],
    [429.5, 'unknown'],
  ])('maps %s to %s without leaking a server message', (status, kind) => {
    expect(classifyHttpFailure(status)).toBe(kind);
  });
});

describe('Retry-After', () => {
  it('reads seconds and caps extreme delays', () => {
    expect(parseRetryAfterSeconds('45')).toBe(45);
    expect(parseRetryAfterSeconds('0')).toBe(0);
    expect(parseRetryAfterSeconds(' 15 ')).toBe(15);
    expect(parseRetryAfterSeconds('9999999')).toBe(86_400);
    expect(parseRetryAfterSeconds('10000000000000000000000000')).toBe(null);
  });

  it('reads HTTP dates with a caller-supplied clock', () => {
    const now = Date.parse('2026-11-18T00:00:00.000Z');
    expect(parseRetryAfterSeconds('Wed, 18 Nov 2026 00:00:35 GMT', now)).toBe(35);
    expect(parseRetryAfterSeconds('Tue, 17 Nov 2026 00:00:35 GMT', now)).toBe(null);
    expect(parseRetryAfterSeconds('Thu, 19 Nov 2026 00:00:00 GMT', now)).toBe(86_400);
    expect(parseRetryAfterSeconds('Wed, 18 Nov 2026 00:00:01 GMT', now + 100)).toBe(1);
  });

  it('ignores absent, malformed and negative delays', () => {
    expect(parseRetryAfterSeconds(null)).toBe(null);
    expect(parseRetryAfterSeconds('-10')).toBe(null);
    expect(parseRetryAfterSeconds('not a date')).toBe(null);
    expect(parseRetryAfterSeconds('1.5')).toBe(null);
    expect(parseRetryAfterSeconds('1e3')).toBe(null);
    expect(parseRetryAfterSeconds('+5')).toBe(null);
    expect(parseRetryAfterSeconds('2026-11-18T00:00:35Z')).toBe(null);
    expect(
      parseRetryAfterSeconds('Tue, 18 Nov 2026 00:00:35 GMT', Date.parse('2026-11-18T00:00:00Z')),
    ).toBe(null);
    expect(
      parseRetryAfterSeconds('Wed, 31 Nov 2026 00:00:35 GMT', Date.parse('2026-11-18T00:00:00Z')),
    ).toBe(null);
    expect(parseRetryAfterSeconds('Wed, 18 Nov 2026 00:00:35 UTC')).toBe(null);
    expect(parseRetryAfterSeconds('x'.repeat(129))).toBe(null);
    expect(parseRetryAfterSeconds('Wed, 18 Nov 2026 00:00:35 GMT', NaN)).toBe(null);
  });
});

describe('versioned read compatibility', () => {
  const path = '/v1/admin/notifications';
  const missing = {
    response: { status: 404 },
    error: { message: 'Cannot GET ' + path + '?limit=20' },
  };

  it('uses one legacy read when the older API reports a missing URI with its query string', async () => {
    const legacy = { response: { status: 200 }, data: { data: [], nextCursor: null } };
    const read = vi.fn().mockResolvedValueOnce(missing).mockResolvedValueOnce(legacy);
    await expect(readCompatibleApiRoute(path, new AbortController().signal, read)).resolves.toBe(
      legacy,
    );
    expect(read.mock.calls).toEqual([[true], [false]]);
  });

  it.each([
    { response: { status: 404 }, error: { message: 'Notification not found' } },
    { response: { status: 404 }, error: { message: 'Cannot GET /v1/notifications' } },
    { response: { status: 401 } },
    { response: { status: 403 } },
    { response: { status: 429 } },
  ])('preserves the original response without fallback: %j', async (result) => {
    const read = vi.fn().mockResolvedValue(result);
    await expect(readCompatibleApiRoute(path, new AbortController().signal, read)).resolves.toBe(
      result,
    );
    expect(read.mock.calls).toEqual([[true]]);
  });

  it('does not start a legacy request after the read is aborted', async () => {
    const controller = new AbortController();
    const read = vi.fn(async () => {
      controller.abort();
      return missing;
    });
    await expect(readCompatibleApiRoute(path, controller.signal, read)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(read.mock.calls).toEqual([[true]]);
  });
});

describe('fetch-based read compatibility', () => {
  const path = '/v1/users/me';
  it('returns the legacy response when the versioned GET is unregistered', async () => {
    const legacy = Response.json({ id: 'account' });
    const read = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ message: 'Cannot GET ' + path }, { status: 404 }))
      .mockResolvedValueOnce(legacy);

    await expect(readCompatibleFetchRoute(path, undefined, read)).resolves.toBe(legacy);
    expect(read.mock.calls).toEqual([[true], [false]]);
  });

  it.each(['{"message":"Account not found"}', '<html>Not found</html>'])(
    'preserves an unrelated 404 and its response body: %s',
    async (body) => {
      const response = new Response(body, { status: 404 });
      const read = vi.fn().mockResolvedValue(response);

      await expect(readCompatibleFetchRoute(path, undefined, read)).resolves.toBe(response);
      await expect(response.text()).resolves.toBe(body);
      expect(read).toHaveBeenCalledExactlyOnceWith(true);
    },
  );
});

describe('versioned auth POST compatibility', () => {
  const path = '/auth/password-reset/reset';
  const versionedPath = '/v1' + path;
  const missingRoute = {
    response: { status: 404 },
    error: { message: 'Cannot POST ' + versionedPath },
  };

  it('falls back once, including when the legacy request fails', async () => {
    const legacy = { response: { status: 503 } };
    const post = vi.fn().mockResolvedValueOnce(missingRoute).mockResolvedValueOnce(legacy);
    await expect(postCompatibleApiRoute(path, post)).resolves.toBe(legacy);
    expect(post.mock.calls).toEqual([[versionedPath], [path]]);
  });

  it.each([
    [200, undefined],
    [400, undefined],
    [401, undefined],
    [403, undefined],
    [404, 'Account not found'],
    [404, 'Cannot GET ' + versionedPath],
    [404, 'Cannot POST ' + versionedPath + '/other'],
    [404, 'Cannot POST ' + versionedPath + '?token=unexpected'],
    [409, undefined],
    [429, 'Cannot POST ' + versionedPath],
    [503, undefined],
  ])(
    'keeps a %i response without replay when the route was not explicitly missing (%s)',
    async (status, message) => {
      const result = { response: { status }, error: { message } };
      const post = vi.fn().mockResolvedValue(result);
      await expect(postCompatibleApiRoute(path, post)).resolves.toBe(result);
      expect(post).toHaveBeenCalledExactlyOnceWith(versionedPath);
    },
  );

  it('lets the caller reject fallback for an obsolete POST', async () => {
    const post = vi.fn().mockResolvedValue(missingRoute);
    await expect(postCompatibleApiRoute(path, post, () => false)).resolves.toBe(missingRoute);
    expect(post).toHaveBeenCalledExactlyOnceWith(versionedPath);
  });

  it('passes transport errors through without replaying credentials', async () => {
    const failure = new TypeError('connection lost');
    const post = vi.fn().mockRejectedValue(failure);
    await expect(postCompatibleApiRoute(path, post)).rejects.toBe(failure);
    expect(post).toHaveBeenCalledExactlyOnceWith(versionedPath);
  });

  it('preserves an unrelated fetch error response and its unconsumed body', async () => {
    const error = new Response('<html>Not found</html>', { status: 404 });
    const post = vi.fn().mockResolvedValue(error);
    await expect(postCompatibleFetchRoute(path, post)).resolves.toBe(error);
    await expect(error.text()).resolves.toBe('<html>Not found</html>');
    expect(post).toHaveBeenCalledExactlyOnceWith(versionedPath);
  });
});

describe('versioned account writes', () => {
  const path = '/users/me/preferences';
  const versioned = '/v1' + path;

  it('uses the unversioned PATCH only after an explicit missing-route response', async () => {
    const saved = { response: { status: 200 }, data: { preferredLocale: 'uk' } };
    const write = vi
      .fn()
      .mockResolvedValueOnce({
        response: { status: 404 },
        error: { message: 'Cannot PATCH ' + versioned },
      })
      .mockResolvedValueOnce(saved);

    await expect(writeCompatibleApiRoute('PATCH', path, write)).resolves.toBe(saved);
    expect(write.mock.calls).toEqual([[versioned], [path]]);
  });

  it.each([
    'Cannot POST ' + versioned,
    'Cannot PATCH ' + versioned + '/workouts',
    'Account not found',
  ])('keeps a 404 from another method or resource: %s', async (message) => {
    const failed = { response: { status: 404 }, error: { message } };
    const write = vi.fn().mockResolvedValue(failed);
    await expect(writeCompatibleApiRoute('PATCH', path, write)).resolves.toBe(failed);
    expect(write).toHaveBeenCalledExactlyOnceWith(versioned);
  });
});

describe('versioned avatar fetch compatibility', () => {
  const path = '/users/me/avatar';
  const uri = '/v1' + path;

  it.each(['POST', 'DELETE'])('falls back once for the exact missing %s route', async (method) => {
    const response = new Response(null, { status: 200 });
    const send = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ message: `Cannot ${method} ${uri}` }, { status: 404 }))
      .mockResolvedValueOnce(response);
    await expect(writeCompatibleFetchRoute(method, path, send)).resolves.toBe(response);
    expect(send.mock.calls).toEqual([[uri], [path]]);
  });

  it('keeps a resource 404 and its original body', async () => {
    const error = { message: 'Avatar not found' };
    const response = Response.json(error, { status: 404 });
    const send = vi.fn().mockResolvedValue(response);
    await expect(writeCompatibleFetchRoute('DELETE', path, send)).resolves.toBe(response);
    await expect(response.json()).resolves.toEqual(error);
    expect(send).toHaveBeenCalledExactlyOnceWith(uri);
  });
});

describe('versioned write path parameters', () => {
  const template = '/notifications/{id}/read';
  const route = { template, pathParams: { id: 'item /1' } };

  it('matches the encoded ID in the router response while keeping the client path typed', async () => {
    const success = { response: { status: 200 } };
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        response: { status: 404 },
        error: { message: 'Cannot PATCH /v1/notifications/item%20%2F1/read' },
      })
      .mockResolvedValueOnce(success);
    await expect(writeCompatibleApiRoute('PATCH', route, send)).resolves.toBe(success);
    expect(send.mock.calls).toEqual([['/v1' + template], [template]]);
  });

  it.each([
    'Cannot PATCH /v1/notifications/{id}/read',
    'Cannot PATCH /v1/notifications/other/read',
    'Notification not found',
  ])('does not fall back for a template or unrelated 404: %s', async (message) => {
    const failure = { response: { status: 404 }, error: { message } };
    const send = vi.fn().mockResolvedValue(failure);
    await expect(writeCompatibleApiRoute('PATCH', route, send)).resolves.toBe(failure);
    expect(send).toHaveBeenCalledExactlyOnceWith('/v1' + template);
  });
});
