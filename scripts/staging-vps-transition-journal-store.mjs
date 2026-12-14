// VPS10e: durable journal publication candidate, no privileged entrypoint.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  proposeJournalAppend,
  validateTransitionJournal,
} from './staging-vps-transition-journal.mjs';

const name = 'vps-postgres-transition-journal.json';
const temporaryPrefix = '.' + name + '.pending-';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const exact = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const limit = 32768;

export function assertNoPendingJournalPublication(entries) {
  assert.ok(Array.isArray(entries));
  assert.ok(!entries.some((entry) => entry.startsWith(temporaryPrefix)));
}

function readPrivate(path, uid) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const info = fstatSync(fd);
    assert.ok(info.isFile() && info.uid === uid && info.nlink === 1);
    assert.equal(info.mode & 0o7777, 0o600);
    assert.ok(info.size > 0 && info.size <= limit);
    const bytes = readFileSync(fd);
    assert.equal(bytes.length, info.size);
    return bytes;
  } finally {
    closeSync(fd);
  }
}

// Only trusted composition may supply this directory/guard. Production must
// use the fixed private staging directory, root ownership and shared lock.
// Tests use an isolated temporary directory and the current uid.
export function createTransitionJournalFileStore({ directory, guard, verifyPath, uid = 0 }) {
  assert.ok(isAbsolute(directory) && resolve(directory) === directory);
  const path = join(directory, name);
  function check() {
    guard();
    verifyPath(directory, 'directory');
    const info = lstatSync(directory);
    assert.ok(info.isDirectory() && info.uid === uid);
    assert.equal(info.mode & 0o7777, 0o700);
    assertNoPendingJournalPublication(readdirSync(directory));
  }
  function read() {
    check();
    const bytes = readPrivate(path, uid);
    if (bytes !== null) verifyPath(path, 'file');
    guard();
    return bytes;
  }
  function publish(expected, bytes) {
    assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limit);
    assert.deepEqual(read(), expected);
    const temp = join(directory, temporaryPrefix + randomUUID());
    // On any failure leave the pending file for manual recovery. Never
    // automatically discard the only evidence of an interrupted publication.
    const fd = openSync(
      temp,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    guard();
    verifyPath(directory, 'directory');
    assert.deepEqual(readPrivate(path, uid), expected);
    renameSync(temp, path);
    const dir = openSync(
      directory,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
    assert.deepEqual(read(), bytes);
  }
  return { read, publish };
}

// The checkpoint adapter must be independently trusted and durable, with
// atomic compare-and-set per operation. A missing checkpoint is NOT genesis.
// The explicit genesis record must be independently provisioned beforehand.
function checkCheckpoint(checkpoint, binding) {
  exact(checkpoint, ['operationId', 'bindingSha256', 'sequence', 'journalSha256']);
  assert.equal(checkpoint.operationId, binding.operationId);
  assert.equal(checkpoint.bindingSha256, hash(JSON.stringify(binding)));
  assert.ok(Number.isSafeInteger(checkpoint.sequence) && checkpoint.sequence >= 0);
  if (checkpoint.sequence === 0) assert.equal(checkpoint.journalSha256, null);
  else assert.match(checkpoint.journalSha256, /^[a-f0-9]{64}$/);
}

function validatePair(bytes, checkpoint, binding, now) {
  checkCheckpoint(checkpoint, binding);
  if (bytes === null) {
    assert.equal(checkpoint.sequence, 0);
    return null;
  }
  assert.ok(checkpoint.sequence > 0);
  const result = validateTransitionJournal(bytes, binding, checkpoint.journalSha256, now);
  assert.equal(result.sequence, checkpoint.sequence);
  return result;
}

// No writer release callback. Failure after local publication leaves a
// mismatched pair; future invocations reject it before attempting mutation.
export async function persistTransitionJournalEvent(binding, event, adapters) {
  try {
    for (const key of [
      'withLock',
      'guard',
      'readJournal',
      'publishJournal',
      'readCheckpoint',
      'advanceCheckpoint',
      'clock',
    ])
      assert.equal(typeof adapters?.[key], 'function');
    return await adapters.withLock(async () => {
      await adapters.guard();
      const checkpoint = structuredClone(await adapters.readCheckpoint());
      const prior = await adapters.readJournal();
      validatePair(prior, checkpoint, binding, adapters.clock());
      const next = proposeJournalAppend(
        prior,
        binding,
        checkpoint.journalSha256,
        event,
        adapters.clock(),
      );
      const updated = {
        ...checkpoint,
        sequence: next.sequence,
        journalSha256: next.checkpointSha256,
      };
      assert.equal(updated.sequence, checkpoint.sequence + 1);
      await adapters.guard();
      assert.deepEqual(await adapters.readCheckpoint(), checkpoint);
      assert.deepEqual(await adapters.readJournal(), prior);
      await adapters.publishJournal(prior, Buffer.from(next.bytes));
      await adapters.guard();
      assert.deepEqual(await adapters.readJournal(), next.bytes);
      // External CAS must only succeed for this exact prior checkpoint.
      await adapters.advanceCheckpoint(checkpoint, updated);
      await adapters.guard();
      const finalCheckpoint = await adapters.readCheckpoint();
      const finalBytes = await adapters.readJournal();
      assert.deepEqual(finalCheckpoint, updated);
      assert.deepEqual(finalBytes, next.bytes);
      const verified = validatePair(finalBytes, finalCheckpoint, binding, adapters.clock());
      return {
        ...verified,
        persisted: true,
        automaticBootAuthorized: false,
        deploymentAuthorized: false,
      };
    });
  } catch {
    throw new Error('Transition journal publication rejected; HOLD — inspect both copies');
  }
}
