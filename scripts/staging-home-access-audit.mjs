// Operator-side read-only audit CLI. Never prints request credentials or policy identities.
import assert from 'node:assert/strict';
import { constants, openSync, fstatSync, readFileSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditHomeAccess, cloudflareReader } from './staging-home-access.mjs';

export function readPrivateInput(path, limit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    assert.ok(
      st.isFile() &&
        st.uid === process.getuid() &&
        st.nlink === 1 &&
        (st.mode & 0o7777) === 0o600 &&
        st.size > 0 &&
        st.size <= limit,
    );
    const buffer = readFileSync(fd);
    assert.equal(buffer.length, st.size);
    return buffer.toString('utf8');
  } finally {
    closeSync(fd);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, reviewPath, tokenPath, ...extra] = process.argv.slice(2);
    assert.equal(command, 'audit');
    assert.ok(reviewPath && tokenPath && !extra.length);
    const review = JSON.parse(readPrivateInput(reviewPath, 32768));
    const token = readPrivateInput(tokenPath, 1024).trim();
    const result = await auditHomeAccess(review, cloudflareReader(token));
    console.log(JSON.stringify(result));
  } catch {
    console.error('Cloudflare Access audit rejected; no deployment authorization.');
    process.exitCode = 1;
  }
}
