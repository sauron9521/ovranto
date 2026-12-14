import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  createTransitionJournalFileStore,
  persistTransitionJournalEvent,
} from './staging-vps-transition-journal-store.mjs';

const hex = (n) => n.toString(16).padStart(2, '0').repeat(32);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const now = Date.parse('2026-12-14T17:00:00.000Z');
const event = (phase) => ({
  phase,
  recordedAt: new Date(now).toISOString(),
  evidenceSha256: hex(8),
});
const binding = {
  operationId: '00000000-0000-4000-8000-000000000002',
  machineIdSha256: hex(1),
  legacyReceiptSha256: hex(2),
  candidateRef: 'ghcr.io/sauron9521/ovranto-postgres-recovery@sha256:' + hex(3),
  previousVolumeIdentitySha256: hex(4),
  finalVolumeIdentitySha256: hex(5),
  rehearsalVolumeIdentitySha256: hex(6),
  barrierSha256: hex(7),
};
const name = 'vps-postgres-transition-journal.json';
const genesis = {
  operationId: binding.operationId,
  bindingSha256: hash(JSON.stringify(binding)),
  sequence: 0,
  journalSha256: null,
};
const rejected = /Transition journal publication rejected; HOLD/;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ovranto-journal-'));
  const directory = join(root, 'journal');
  mkdirSync(directory, { mode: 0o700 });
  let checkpoint = structuredClone(genesis);
  let locked = false;
  let advances = 0;
  const guard = () => assert.equal(locked, true);
  const store = createTransitionJournalFileStore({
    directory,
    guard,
    uid: process.getuid(),
    verifyPath: (path) => assert.equal(realpathSync(path), path),
  });
  const adapters = {
    withLock: async (callback) => {
      assert.equal(locked, false);
      locked = true;
      try {
        return await callback();
      } finally {
        locked = false;
      }
    },
    guard,
    readJournal: store.read,
    publishJournal: store.publish,
    readCheckpoint: () => structuredClone(checkpoint),
    advanceCheckpoint: (expected, next) => {
      guard();
      assert.deepEqual(expected, checkpoint);
      advances++;
      checkpoint = structuredClone(next);
    },
    clock: () => now,
  };
  return {
    root,
    directory,
    adapters,
    path: join(directory, name),
    run: (phase) => persistTransitionJournalEvent(binding, event(phase), adapters),
    get checkpoint() {
      return structuredClone(checkpoint);
    },
    get advances() {
      return advances;
    },
    setCheckpoint: (value) => {
      checkpoint = value;
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}
async function isolated(f) {
  for (const phase of [
    'WRITERS_FENCED',
    'FINAL_COPY_VERIFIED',
    'PREVIOUS_STOPPED',
    'CANDIDATE_ISOLATED',
  ])
    await f.run(phase);
}

test('durable publication uses private file, advances checkpoint and preserves sticky exposure', async () => {
  const f = fixture();
  try {
    await isolated(f);
    const exposed = await f.run('WRITE_EXPOSURE_POSSIBLE');
    assert.equal(exposed.persisted, true);
    assert.equal(exposed.writeBoundary, 'POSSIBLE');
    assert.equal(exposed.writerReleaseAuthorized, false);
    assert.equal(exposed.automaticBootAuthorized, false);
    assert.equal(f.checkpoint.sequence, 5);
    assert.equal(f.checkpoint.journalSha256, hash(readFileSync(f.path)));
    assert.equal(lstatSync(f.path).mode & 0o7777, 0o600);
    assert.deepEqual(readdirSync(f.directory), [name]);
    assert.equal((await f.run('INTERRUPTED')).writeBoundary, 'POSSIBLE');
    await assert.rejects(f.run('TRAFFIC_RELEASED'), rejected);
  } finally {
    f.dispose();
  }
});

test('failure before publishing or orphaned pending file cannot advance checkpoint', async () => {
  const f = fixture();
  try {
    await isolated(f);
    const before = readFileSync(f.path);
    const checkpoint = f.checkpoint;
    const publish = f.adapters.publishJournal;
    f.adapters.publishJournal = () => {
      throw new Error('injected prepublication failure');
    };
    await assert.rejects(f.run('WRITE_EXPOSURE_POSSIBLE'), rejected);
    assert.deepEqual(readFileSync(f.path), before);
    assert.deepEqual(f.checkpoint, checkpoint);
    f.adapters.publishJournal = publish;
    const pending = join(f.directory, '.' + name + '.pending-crash');
    writeFileSync(pending, 'interrupted write', { mode: 0o600 });
    await assert.rejects(f.run('WRITE_EXPOSURE_POSSIBLE'), rejected);
    assert.equal(readFileSync(pending, 'utf8'), 'interrupted write');
    assert.deepEqual(f.checkpoint, checkpoint);
  } finally {
    f.dispose();
  }
});

test('actual child SIGKILL after fsynced journal publication leaves a mismatched pair and blocks retry', async () => {
  const f = fixture();
  try {
    await isolated(f);
    const checkpoint = f.checkpoint;
    const moduleUrl = new URL('./staging-vps-transition-journal-store.mjs', import.meta.url).href;
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import { createTransitionJournalFileStore, persistTransitionJournalEvent } from ${JSON.stringify(moduleUrl)};
      const binding = ${JSON.stringify(binding)};
      const checkpoint = ${JSON.stringify(checkpoint)};
      const guard = () => {};
      const store = createTransitionJournalFileStore({
        directory: ${JSON.stringify(f.directory)},
        uid: process.getuid(), guard, verifyPath: guard,
      });
      await persistTransitionJournalEvent(binding, ${JSON.stringify(event('WRITE_EXPOSURE_POSSIBLE'))}, {
        withLock: (fn) => fn(), guard,
        readJournal: store.read, publishJournal: store.publish,
        readCheckpoint: () => checkpoint,
        advanceCheckpoint: () => process.kill(process.pid, 'SIGKILL'),
        clock: () => ${now},
      });
    `,
      ],
      { timeout: 10000 },
    );
    assert.equal(child.signal, 'SIGKILL');
    const published = readFileSync(f.path);
    assert.equal(JSON.parse(published.toString()).entries.at(-1).writeBoundary, 'POSSIBLE');
    assert.notEqual(hash(published), checkpoint.journalSha256);
    await assert.rejects(f.run('WRITE_EXPOSURE_POSSIBLE'), rejected);
    assert.deepEqual(f.checkpoint, checkpoint);
    assert.deepEqual(readFileSync(f.path), published);
  } finally {
    f.dispose();
  }
});

test('lost checkpoint, rolled-back journal, symlink and insecure mode fail closed', async () => {
  const f = fixture();
  try {
    f.setCheckpoint(null);
    await assert.rejects(f.run('WRITERS_FENCED'), rejected);
    f.setCheckpoint(structuredClone(genesis));
    await isolated(f);
    const old = readFileSync(f.path);
    await f.run('WRITE_EXPOSURE_POSSIBLE');
    const latest = readFileSync(f.path);
    writeFileSync(f.path, old);
    await assert.rejects(f.run('TRAFFIC_RELEASED'), rejected);
    writeFileSync(f.path, latest);
    chmodSync(f.path, 0o644);
    await assert.rejects(f.run('TRAFFIC_RELEASED'), rejected);
    const outside = join(f.root, 'outside');
    writeFileSync(outside, latest, { mode: 0o600 });
    rmSync(f.path);
    symlinkSync(outside, f.path);
    await assert.rejects(f.run('TRAFFIC_RELEASED'), rejected);
    assert.deepEqual(readFileSync(outside), latest);
    assert.equal(f.checkpoint.sequence, 5);
  } finally {
    f.dispose();
  }
});

test('checkpoint failure after publication never rolls back and a confirmed CAS remains monotonic', async () => {
  const f = fixture();
  try {
    await isolated(f);
    const advance = f.adapters.advanceCheckpoint;
    f.adapters.advanceCheckpoint = (expected, next) => {
      advance(expected, next);
      throw new Error('lost acknowledgment');
    };
    await assert.rejects(f.run('WRITE_EXPOSURE_POSSIBLE'), rejected);
    assert.equal(f.checkpoint.sequence, 5);
    assert.equal(hash(readFileSync(f.path)), f.checkpoint.journalSha256);
    f.adapters.advanceCheckpoint = advance;
    await assert.rejects(f.run('WRITE_EXPOSURE_POSSIBLE'), rejected);
    assert.equal((await f.run('INTERRUPTED')).writeBoundary, 'POSSIBLE');
  } finally {
    f.dispose();
  }
});
