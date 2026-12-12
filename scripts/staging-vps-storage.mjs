// VPS02: read-only readiness. Never create or rotate credentials or volumes.
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { lstatSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hostPaths, verifyOwnedPath } from './staging-home-executor.mjs';
import { checkHomeInputs } from './staging-home-inputs.mjs';

const files = ['.env.staging', '.env.bootstrap', 'users.acl', 'smtp.crt', 'smtp.key', 'smtp.auth'];

export async function checkVpsStorageInputs({
  uid = process.getuid?.(),
  code = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, ''),
  verifyPath = verifyOwnedPath,
  inspect = lstatSync,
  checkInputs = checkHomeInputs,
} = {}) {
  assert.equal(uid, 0);
  assert.equal(code, hostPaths.code);
  const directory = hostPaths.inputs;
  assert.equal(dirname(directory), hostPaths.private);
  // The code tree must already have been reviewed before importing it.
  verifyPath(code, 'directory');
  for (const path of [hostPaths.private, directory]) {
    verifyPath(path, 'directory');
    assert.equal(inspect(path).mode & 0o7777, 0o700);
  }
  for (const file of files) verifyPath(join(directory, file), 'file');
  await checkInputs(directory);
  return { inputsReady: true, deploymentAuthorized: false };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.deepEqual(process.argv.slice(2), ['check-inputs']);
    await checkVpsStorageInputs();
    process.stdout.write('VPS private staging inputs PASS; no deployment authorized.\n');
  } catch {
    process.stderr.write('VPS private staging inputs rejected; no deployment authorized.\n');
    process.exitCode = 1;
  }
}
