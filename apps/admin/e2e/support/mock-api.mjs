import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const port = Number(process.env.ADMIN_E2E_API_PORT ?? 3311);
const adminOrigin = 'http://localhost:3310';
const adminCookie = '__Host-admin-sid';
const regularCookie = '__Host-sid';
const sessions = new Map();
const operatorId = '00000000-0000-4000-8000-000000000009';
const plainAdminId = '00000000-0000-4000-8000-000000000010';
const application = {
  id: '00000000-0000-4000-8000-000000000011',
  userId: '00000000-0000-4000-8000-000000000012',
  status: 'PENDING',
  createdAt: '2026-11-27T09:00:00.000Z',
  applicantNote: 'Fixture pending application',
};

const send = (response, status, body = null, headers = {}) => {
  const meta = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers };
  if (body === null) {
    response.writeHead(status, meta);
    response.end();
  } else {
    response.writeHead(status, { ...meta, 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  }
};

const cookie = (request, name) => {
  const header = request.headers.cookie ?? '';
  const pair = header
    .split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + '='));
  return pair ? pair.slice(name.length + 1) : undefined;
};
const setAdmin = (token) =>
  [adminCookie + '=' + token, 'Path=/', 'Max-Age=900', 'Secure', 'HttpOnly', 'SameSite=Lax'].join(
    '; ',
  );
const clearAdmin = () =>
  [adminCookie + '=', 'Path=/', 'Max-Age=0', 'Secure', 'HttpOnly', 'SameSite=Lax'].join('; ');

const directoryUser = {
  id: '00000000-0000-4000-8000-000000000019',
  email: 'fixture-trainer@example.test',
  role: 'TRAINER',
  status: 'ACTIVE',
  createdAt: '2026-11-01T00:00:00.000Z',
};
const directoryUsers = Array.from({ length: 23 }, (_, index) => ({
  ...directoryUser,
  id: '00000000-0000-4000-8000-' + String(100 + index).padStart(12, '0'),
  email: 'fixture-paged-' + (index + 1) + '@example.test',
  status: index === 21 ? 'ACTIVE' : 'SUSPENDED',
  createdAt:
    index === 20
      ? '2026-11-01T23:59:59.999Z'
      : index === 22
        ? '2026-11-02T00:00:00.000Z'
        : directoryUser.createdAt,
}));

const server = createServer(async (request, response) => {
  const { pathname: path, searchParams } = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (path === '/__health') return send(response, 200, { status: 'ok' });
  if (path === '/health/ready') return send(response, 200, { status: 'ok' });

  if (request.method === 'POST' && path === '/auth/login') {
    return send(
      response,
      200,
      { mfaRequired: false },
      {
        'set-cookie':
          regularCookie + '=ordinary-test-token; Path=/; Secure; HttpOnly; SameSite=Lax',
      },
    );
  }

  if (
    request.method === 'POST' &&
    (path === '/v1/auth/admin-login' || path === '/auth/admin-login')
  ) {
    if (request.headers.origin && request.headers.origin !== adminOrigin) {
      return send(response, 403, { message: 'Untrusted origin' });
    }
    let body;
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return send(response, 400, { message: 'Invalid body' });
    }
    if (
      body.password !== 'FixturePassword123!' ||
      !['admin@example.test', 'pending@example.test', 'plain-admin@example.test'].includes(
        body.email,
      )
    ) {
      return send(response, 401, { message: 'Invalid credentials' });
    }
    const token = randomUUID();
    const pending = body.email === 'pending@example.test';
    sessions.set(token, {
      owner: body.email,
      id: body.email === 'plain-admin@example.test' ? plainAdminId : operatorId,
      pending,
      inboxAllowed: body.email === 'admin@example.test',
      notice: {
        id: randomUUID(),
        type: 'admin.trainer.review.required',
        category: 'ACCOUNT',
        templateKey: 'admin.trainer.review.required',
        createdAt: application.createdAt,
        readAt: null,
      },
    });
    return send(response, 200, { mfaRequired: pending }, { 'set-cookie': setAdmin(token) });
  }

  const token = cookie(request, adminCookie);
  const session = sessions.get(token);
  // Deterministic fixture proof only; real cryptography is covered by PostgreSQL API tests.
  if (request.method === 'POST' && path === '/v1/auth/admin-mfa/totp') {
    if (request.headers.origin !== adminOrigin) {
      return send(response, 403, { message: 'Untrusted origin' });
    }
    if (!session?.pending)
      return send(response, 401, { message: 'Invalid administrative verification' });
    let body;
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return send(response, 400, { message: 'Invalid body' });
    }
    if (
      !body ||
      typeof body !== 'object' ||
      Object.keys(body).length !== 1 ||
      typeof body.code !== 'string' ||
      !/^[0-9]{6}$/.test(body.code)
    ) {
      return send(response, 400, { message: 'Invalid body' });
    }
    if (body.code !== '001234')
      return send(response, 401, { message: 'Invalid administrative verification' });
    const rotated = randomUUID();
    sessions.delete(token);
    sessions.set(rotated, { ...session, pending: false });
    return send(response, 200, { mfaRequired: false }, { 'set-cookie': setAdmin(rotated) });
  }

  if (
    request.method === 'GET' &&
    (path === '/auth/admin-session' || path === '/v1/auth/admin-session')
  ) {
    if (!session || session.pending) return send(response, 401, { message: 'Unauthorized' });
    return send(response, 200, { id: session.id, role: 'ADMIN' });
  }

  if (
    request.method === 'POST' &&
    (path === '/v1/auth/admin-sign-out' || path === '/auth/admin-sign-out')
  ) {
    if (!session) return send(response, 401, { message: 'Unauthorized' });
    sessions.delete(token);
    return send(response, 204, null, { 'set-cookie': clearAdmin() });
  }

  if (request.method === 'POST' && path === '/auth/admin-sessions/revoke-all') {
    if (!session || session.pending) return send(response, 401, { message: 'Unauthorized' });
    for (const [key, other] of sessions) {
      if (other.owner === session.owner) sessions.delete(key);
    }
    return send(response, 204, null, { 'set-cookie': clearAdmin() });
  }

  // Test-only control: revoke the current fixture session's operator permission,
  // without revoking its separate Admin console session.
  if (request.method === 'POST' && path === '/__fixture/revoke-inbox') {
    if (!session || session.pending) return send(response, 401);
    session.inboxAllowed = false;
    return send(response, 204);
  }

  if (request.method === 'POST' && path === '/__fixture/fail-trainer-queue-once') {
    if (!session || session.pending) return send(response, 401);
    session.failTrainerQueueOnce = true;
    return send(response, 204);
  }

  if (request.method === 'POST' && path === '/__fixture/fail-directory-once') {
    if (!session || session.pending) return send(response, 401);
    session.failDirectoryOnce = true;
    return send(response, 204);
  }

  if (request.method === 'POST' && path === '/__fixture/fail-user-detail-once') {
    if (!session || session.pending) return send(response, 401);
    session.failUserDetailOnce = true;
    return send(response, 204);
  }

  const adminPath = path.replace(/^\/v1(?=\/admin\/)/, '');
  if (request.method === 'GET' && adminPath === '/admin/users') {
    if (!session || session.pending) return send(response, 401);
    if (session.id !== operatorId) return send(response, 403);
    if (session.failDirectoryOnce) {
      session.failDirectoryOnce = false;
      return send(response, 503);
    }

    const page = Number(searchParams.get('page'));
    const take = Number(searchParams.get('limit'));
    const skip = (page - 1) * take;
    const matches =
      searchParams.get('search') === 'fixture-trainer' && searchParams.get('role') === 'TRAINER';
    const paged =
      searchParams.get('search') === 'fixture-paged' && searchParams.get('role') === 'TRAINER';
    const users = paged ? directoryUsers : matches ? [directoryUser] : [];
    const status = searchParams.get('status');
    const from = searchParams.get('createdFrom');
    const to = searchParams.get('createdTo');
    const filtered = users.filter(
      (row) =>
        (!status || row.status === status) &&
        (!from || Date.parse(row.createdAt) >= Date.parse(from)) &&
        (!to || Date.parse(row.createdAt) <= Date.parse(to)),
    );
    return send(response, 200, {
      data: filtered.slice(skip, skip + take),
      meta: { total: filtered.length, skip, take, totalPages: Math.ceil(filtered.length / take) },
    });
  }
  if (request.method === 'GET' && adminPath.startsWith('/admin/users/')) {
    if (!session || session.pending) return send(response, 401);
    if (session.id !== operatorId) return send(response, 403);
    if (session.failUserDetailOnce) {
      session.failUserDetailOnce = false;
      return send(response, 503);
    }
    const id = adminPath.slice('/admin/users/'.length);
    const user = directoryUsers.find((row) => row.id === id);
    return user
      ? send(response, 200, { ...user, emailVerified: true, updatedAt: user.createdAt })
      : send(response, 404);
  }
  if (adminPath === '/admin/trainer-applications' || adminPath.startsWith('/admin/notifications')) {
    if (!session || session.pending) return send(response, 401);
    if (!session.inboxAllowed) return send(response, 403);
    const owner = request.headers['x-inbox-owner'];
    if (owner !== undefined && owner !== session.id) return send(response, 409);
    if (request.method === 'GET' && adminPath === '/admin/trainer-applications') {
      if (session.failTrainerQueueOnce) {
        session.failTrainerQueueOnce = false;
        return send(response, 503);
      }
      return send(response, 200, [application]);
    }
    if (request.method === 'GET' && adminPath === '/admin/notifications/unread-count') {
      return send(response, 200, { count: session.notice.readAt === null ? 1 : 0 });
    }
    if (request.method === 'GET' && adminPath === '/admin/notifications') {
      const unread = new URL(request.url, adminOrigin).searchParams.get('unread') === 'true';
      return send(response, 200, {
        data: unread && session.notice.readAt !== null ? [] : [session.notice],
        nextCursor: null,
      });
    }
    if (
      request.method === 'PATCH' &&
      adminPath === '/admin/notifications/' + session.notice.id + '/read'
    ) {
      session.notice.readAt ??= new Date().toISOString();
      return send(response, 200, session.notice);
    }
    if (request.method === 'POST' && adminPath === '/admin/notifications/read-all') {
      session.notice.readAt ??= new Date().toISOString();
      return send(response, 204);
    }
    return send(response, 404);
  }

  if (request.method === 'GET' && path === '/users/me') {
    if (cookie(request, regularCookie) === 'ordinary-test-token') {
      return send(response, 200, { id: 'ordinary-user', role: 'ADMIN' });
    }
    return send(response, 401, { message: 'Unauthorized' });
  }
  return send(response, 404, { message: 'Not found' });
});
server.listen(port, '127.0.0.1');
