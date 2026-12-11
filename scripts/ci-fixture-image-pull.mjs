// Only for disposable fixtures using reviewed, immutable public image references.
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const pinnedImage = /^[a-z0-9][a-z0-9._/-]*(?::[a-zA-Z0-9_.-]+)?@sha256:[a-f0-9]{64}$/;
const retryDelays = [2_000, 5_000, 10_000];

function validate(image) {
  if (typeof image !== 'string' || !pinnedImage.test(image)) {
    throw new Error('Disposable image pull requires a pinned digest.');
  }
}

function transientPullFailure(error) {
  const stderr = String(error?.stderr ?? '');
  // Never print raw Docker errors: credentials and private endpoints may be present.
  return (
    error?.code === 'ETIMEDOUT' ||
    /(?:unexpected status from (?:GET|POST|HEAD) request to [^\s]+|status code|HTTP(?: status)?)[: ]+5(?:00|02|03|04)\b/i.test(
      stderr,
    ) ||
    /\b(?:connection reset by peer|TLS handshake timeout|i\/o timeout|temporary failure in name resolution|context deadline exceeded|unexpected EOF)\b/i.test(
      stderr,
    )
  );
}

const runDocker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    timeout: 120_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/** Retry only immutable image acquisition, never container execution or test assertions. */
export async function pullFixtureImage(
  image,
  {
    docker = runDocker,
    platform,
    sleep = delay,
    log = (message) => console.error(message),
    reuseLocal = false,
  } = {},
) {
  validate(image);
  if (platform !== undefined && platform !== 'linux/amd64') {
    throw new Error('Unsupported disposable fixture image platform.');
  }
  if (reuseLocal && platform === undefined) {
    try {
      docker('image', 'inspect', image);
      return;
    } catch {
      // A missing local image must be acquired at its original digest.
    }
  }
  const args = ['pull', ...(platform ? ['--platform', platform] : []), image];
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      docker(...args);
      return;
    } catch (error) {
      const retryable = transientPullFailure(error);
      if (!retryable || attempt === retryDelays.length) {
        const message =
          'Disposable image pull failed: ' +
          image +
          ' (' +
          (retryable
            ? 'transient network failure; retries exhausted'
            : 'non-retryable Docker failure') +
          ').';
        log(message);
        throw new Error(message);
      }
      log(
        'Disposable image pull: transient network failure for ' +
          image +
          '; retry ' +
          (attempt + 1) +
          '/' +
          retryDelays.length +
          '.',
      );
      await sleep(retryDelays[attempt]);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const images = process.argv.slice(2);
    if (images.length === 0) throw new Error('No disposable fixture image specified.');
    for (const image of images) validate(image);
    for (const image of images) await pullFixtureImage(image, { reuseLocal: true });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
