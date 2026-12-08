import assert from 'node:assert/strict';
import { test } from 'vitest';

import { readAdminTrainerReviewQueue } from '../src/shared/api/admin-trainer-review.ts';

const origin = 'http://127.0.0.1:3001';
const cookie = '__Host-admin-sid=test';
const pending = {
  id: '00000000-0000-4000-8000-000000000097',
  userId: '00000000-0000-4000-8000-000000000098',
  status: 'PENDING',
  createdAt: '2026-12-06T12:00:00.000Z',
  applicantNote: 'I would like to join as a trainer.',
  reviewReason: 'Do not render internal fields',
};
const response = (status, body) => new Response(JSON.stringify(body), { status });

test('reads the versioned queue with the Admin cookie and projects only displayed fields', async () => {
  const queue = await readAdminTrainerReviewQueue(cookie, origin, async (url, init) => {
    assert.equal(url, origin + '/v1/admin/trainer-applications');
    assert.deepEqual(init.headers, { cookie, accept: 'application/json' });
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    return response(200, [pending]);
  });
  assert.deepEqual(queue, {
    kind: 'ready',
    atLimit: false,
    applications: [
      {
        id: pending.id,
        userId: pending.userId,
        createdAt: pending.createdAt,
        applicantNote: pending.applicantNote,
      },
    ],
  });
});

test('distinguishes an empty queue from one at the backend limit', async () => {
  assert.deepEqual(
    await readAdminTrainerReviewQueue(cookie, origin, async () => response(200, [])),
    {
      kind: 'ready',
      atLimit: false,
      applications: [],
    },
  );
  const applications = Array.from({ length: 50 }, (_, index) => ({
    ...pending,
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    applicantNote: null,
  }));
  const queue = await readAdminTrainerReviewQueue(cookie, origin, async () =>
    response(200, applications),
  );
  assert.equal(queue.kind, 'ready');
  assert.equal(queue.atLimit, true);
  assert.equal(queue.applications.length, 50);
});

test('denial or unusable queue data never returns rows or a pending count', async () => {
  for (const [status, body, kind] of [
    [401, [pending], 'unauthenticated'],
    [403, [pending], 'forbidden'],
    [500, [pending], 'unavailable'],
    [200, [{ ...pending, status: 'APPROVED' }], 'unavailable'],
    [200, [{ ...pending, applicantNote: 42 }], 'unavailable'],
    [200, Array(51).fill(pending), 'unavailable'],
  ]) {
    let calls = 0;
    const result = await readAdminTrainerReviewQueue(cookie, origin, async () => {
      calls++;
      return response(status, body);
    });
    assert.deepEqual(result, { kind });
    assert.equal(calls, 1);
  }

  const absent = await readAdminTrainerReviewQueue('', origin, () => {
    assert.fail('The upstream queue must not be called without a cookie');
  });
  assert.deepEqual(absent, { kind: 'unauthenticated' });
});

test('rejects duplicate application identities and out-of-order queue snapshots', async () => {
  const first = { ...pending, id: 'abcdefab-0000-4000-8000-000000000097' };
  const second = { ...pending, id: 'abcdefab-0000-4000-8000-000000000098' };
  for (const applications of [
    [first, first],
    [first, { ...first, id: first.id.toUpperCase() }],
    [first, { ...second, createdAt: '2026-12-05T12:00:00.000Z' }],
  ]) {
    assert.deepEqual(
      await readAdminTrainerReviewQueue(cookie, origin, async () => response(200, applications)),
      { kind: 'unavailable' },
    );
  }
  const valid = await readAdminTrainerReviewQueue(cookie, origin, async () =>
    response(200, [first, second]),
  );
  assert.equal(valid.kind, 'ready');
  assert.equal(valid.applications.length, 2);
});
