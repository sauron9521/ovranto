import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  runReplicaWorkoutProbe,
  replicaWorkoutProbeSource,
} from './full-stack-replica-workout.mjs';

const id = '12345678-1234-4234-8234-123456789abc';
const addresses = ['172.20.0.2', '172.20.0.3'];
const fixture = { key: 'fixture-key', exerciseId: id };

function fakeApi({ mismatch = false, acceptConflict = false, staleSession = false } = {}) {
  const calls = [];
  let revoked = false;
  let issued = false;
  const request = async (url, options) => {
    const parsed = new URL(url);
    const body = options.body && JSON.parse(options.body);
    calls.push({ host: parsed.hostname, path: parsed.pathname, options });
    if (parsed.pathname === '/auth/register') {
      return new Response('{}', {
        status: 201,
        headers: { 'set-cookie': 'session=synthetic; HttpOnly' },
      });
    }
    if (parsed.pathname === '/auth/token') {
      assert.equal(body.password, 'RehearsalOnly123!');
      issued = true;
      return Response.json({ refreshToken: 'initial' });
    }
    if (parsed.pathname === '/auth/token/refresh') {
      assert.ok(issued);
      if (revoked) return new Response(null, { status: 401 });
      assert.equal(body.refreshToken, 'initial');
      return Response.json({ refreshToken: 'replacement' });
    }
    assert.equal(options.headers.cookie, 'session=synthetic');
    if (parsed.pathname === '/auth/sign-out-everywhere') {
      assert.equal(options.method, 'POST');
      revoked = true;
      return new Response(null, { status: 204 });
    }
    if (parsed.pathname === '/users/me') {
      return new Response('{}', { status: revoked && !staleSession ? 401 : 200 });
    }
    if (parsed.pathname === '/workouts') {
      assert.equal(options.headers['idempotency-key'], fixture.key);
      if (body.title === 'Different workout' && !acceptConflict)
        return new Response('{}', { status: 409 });
      const resultId =
        mismatch && parsed.hostname === addresses[1] ? id.replace('12345678', '22345678') : id;
      return Response.json({ id: resultId, title: body.title }, { status: 201 });
    }
    assert.equal(parsed.pathname, '/workouts/' + id);
    return Response.json({ id });
  };
  return { request, calls };
}

test('probes concurrent creation, replay, conflicts and reads on both replicas', async () => {
  const { request, calls } = fakeApi();
  await runReplicaWorkoutProbe(
    request,
    assert,
    addresses,
    fixture,
    'https://app.rehearsal.invalid',
  );
  for (const host of addresses) {
    assert.equal(calls.filter((call) => call.host === host && call.path === '/workouts').length, 3);
    assert.equal(
      calls.filter((call) => call.host === host && call.path === '/workouts/' + id).length,
      1,
    );
  }
  assert.match(replicaWorkoutProbeSource(), /node:assert\/strict/);
});

test('rejects divergent results, missing conflicts and invalid upstreams', async () => {
  for (const settings of [{ mismatch: true }, { acceptConflict: true }, { staleSession: true }]) {
    await assert.rejects(
      runReplicaWorkoutProbe(
        fakeApi(settings).request,
        assert,
        addresses,
        fixture,
        'https://app.rehearsal.invalid',
      ),
    );
  }
  await assert.rejects(
    runReplicaWorkoutProbe(
      fakeApi().request,
      assert,
      [addresses[0], addresses[0]],
      fixture,
      'https://app.rehearsal.invalid',
    ),
  );
});
