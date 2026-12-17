import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';

import { createHash, randomUUID } from 'node:crypto';

import { createProgramWorkoutAttempts } from '../src/features/programs/lib/program-workout-attempt.ts';

const intent = {
  backend: 'https://api.example.test',
  ownerId: '00000000-0000-4000-8000-000000000001',
  assignmentId: '00000000-0000-4000-8000-000000000002',
  programWorkoutId: '00000000-0000-4000-8000-000000000003',
};
const current = () => true;
const digest = async (value) => createHash('sha256').update(value).digest('hex');
const makeKey = () => 'mobile-' + randomUUID();
function memoryStorage() {
  const records = new Map();
  return {
    records,
    read: async (address) => records.get(address) ?? null,
    write: async (address, key) => {
      records.set(address, key);
    },
    remove: async (address) => {
      records.delete(address);
    },
  };
}
const coordinator = (storage) => createProgramWorkoutAttempts(storage, digest, makeKey);
const loseResponse = async () => {
  throw new Error('response lost');
};

test('program workout keys remain stable until confirmed success, including process restart', async () => {
  const storage = memoryStorage();
  const committed = new Map();
  let calls = 0;
  const commit = async (key) => {
    calls++;
    if (!committed.has(key)) committed.set(key, 'workout-' + committed.size);
    return committed.get(key);
  };
  await assert.rejects(
    coordinator(storage).run(intent, current, async (key) => {
      assert.ok([...storage.records.values()].includes(key), 'persist before POST');
      await commit(key);
      await loseResponse();
    }),
    /response lost/,
  );
  const [address] = storage.records.keys();
  assert.match(address, /^ovranto\.program-workout-attempt\.v1\.[0-9a-f]{64}$/);
  const [originalKey] = storage.records.values();
  assert.match(originalKey, /^mobile-[0-9a-f-]+$/);
  // Construct a new coordinator over the same durable storage, simulating restart.
  assert.equal(await coordinator(storage).run(intent, current, commit), 'workout-0');
  assert.equal(calls, 2);
  assert.equal(committed.size, 1);
  assert.equal(storage.records.size, 0);
  assert.equal(await coordinator(storage).run(intent, current, commit), 'workout-1');
  assert.equal(committed.size, 2);
});

test('the attempt is isolated by owner, assignment, day and backend', async () => {
  const storage = memoryStorage();
  const attempts = coordinator(storage);
  const scopes = [
    intent,
    { ...intent, ownerId: '00000000-0000-4000-8000-000000000004' },
    { ...intent, assignmentId: '00000000-0000-4000-8000-000000000004' },
    { ...intent, programWorkoutId: '00000000-0000-4000-8000-000000000004' },
    { ...intent, backend: 'https://other.example.test' },
  ];
  for (const scope of scopes) await assert.rejects(attempts.run(scope, current, loseResponse));
  assert.equal(storage.records.size, scopes.length);
  assert.equal(new Set(storage.records.values()).size, scopes.length);
  await assert.rejects(
    attempts.run({ ...intent, backend: intent.backend + '/' }, current, loseResponse),
  );
  assert.equal(storage.records.size, scopes.length);
});

test('simultaneous calls cannot reserve or send two keys for the same intent', async () => {
  const storage = memoryStorage();
  const attempts = coordinator(storage);
  let sends = 0;
  let release;
  let started;
  const entered = new Promise((resolve) => {
    started = resolve;
  });
  const pending = attempts.run(intent, current, async () => {
    sends++;
    started();
    await new Promise((resolve) => {
      release = resolve;
    });
    return 'created';
  });
  await entered;
  await assert.rejects(
    attempts.run(intent, current, async () => {
      sends++;
    }),
    /вже триває/,
  );
  release();
  assert.equal(await pending, 'created');
  assert.equal(sends, 1);
});

test('storage failures and corrupt keys fail closed without sending or replacing the reservation', async () => {
  const storage = memoryStorage();
  let sends = 0;
  const send = async () => {
    sends++;
  };
  await assert.rejects(
    coordinator({
      ...storage,
      write: async () => {
        throw new Error('native error');
      },
    }).run(intent, current, send),
    /не надіслано/,
  );
  await assert.rejects(
    coordinator({
      ...storage,
      read: async () => {
        throw new Error('native error');
      },
    }).run(intent, current, send),
    /не надіслано/,
  );
  await assert.rejects(coordinator(storage).run(intent, current, loseResponse));
  const [address] = storage.records.keys();
  storage.records.set(address, 'corrupt');
  await assert.rejects(coordinator(storage).run(intent, current, send), /не надіслано/);
  assert.equal(storage.records.get(address), 'corrupt');
  assert.equal(sends, 0);
});

test('session changes while persisting or awaiting response retain the pending key', async () => {
  const storage = memoryStorage();
  let active = true;
  let sends = 0;
  const beforeSend = coordinator({
    ...storage,
    write: async (address, key) => {
      await storage.write(address, key);
      active = false;
    },
  });
  await assert.rejects(
    beforeSend.run(
      intent,
      () => active,
      async () => {
        sends++;
      },
    ),
    /Сесію змінено/,
  );
  const [key] = storage.records.values();
  assert.equal(sends, 0);
  active = true;
  await assert.rejects(
    coordinator(storage).run(
      intent,
      () => active,
      async (retryKey) => {
        assert.equal(retryKey, key);
        sends++;
        active = false;
        return 'created';
      },
    ),
    /Сесію змінено/,
  );
  assert.equal(sends, 1);
  assert.equal([...storage.records.values()][0], key);
});

test('cleanup failure after an acknowledged response preserves the original result and retry key', async () => {
  const storage = memoryStorage();
  const attempts = coordinator({
    ...storage,
    remove: async () => {
      throw new Error('cleanup unavailable');
    },
  });
  let firstKey;
  assert.equal(
    await attempts.run(intent, current, async (key) => {
      firstKey = key;
      return 'created';
    }),
    'created',
  );
  assert.equal(
    await coordinator(storage).run(intent, current, async (key) => {
      assert.equal(key, firstKey);
      return 'created';
    }),
    'created',
  );
  assert.equal(storage.records.size, 0);
});

test('assigned programs use typed API and never retry writes automatically', () => {
  const file = readFileSync(
    new URL('../src/features/programs/model/program-assignments-query.ts', import.meta.url),
    'utf8',
  );
  assert.match(file, /GET\('\/v1\/training-programs\/assignments'/);
  assert.match(file, /GET\('\/v1\/training-programs\/assignments\/\{assignmentId\}'/);
  assert.match(file, /POST\('\/v1\/workouts\/from-program'/);
  assert.match(file, /'Idempotency-Key': key/);
  assert.match(file, /createProgramWorkoutAttempts/);
  assert.match(file, /getScopedApi\(canSend\)/);
  assert.match(file, /attempts\.run/);
  assert.match(file, /retry: false/);
  assert.match(file, /!hasAthleteAccess\(capabilities\)/);
  assert.doesNotMatch(file, /Math\.random/);
});

test('program navigation is protected without dropping athlete workout creation', () => {
  const layout = readFileSync(new URL('../src/app/_layout.tsx', import.meta.url), 'utf8');
  const tabs = readFileSync(new URL('../src/app/(tabs)/_layout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /name="programs\/\[id\]"/);
  assert.match(layout, /name="workouts\/new"/);
  assert.ok(layout.includes('mode={preference}'));
  assert.match(tabs, /<Tabs.Protected guard=\{hasAthleteAccess\(capabilities\)\}>/);
  assert.match(layout, /name="programs\/index"/);
});
