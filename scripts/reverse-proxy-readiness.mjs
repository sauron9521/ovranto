import { get } from 'node:https';
import { setTimeout as sleep } from 'node:timers/promises';

// Caddy may retry initial certificate issuance after 60 seconds when its
// startup storage cleanup races issuance. Keep a bounded margin for that retry.
export const PROXY_READY_TIMEOUT_MS = 90_000;

export async function waitForProxyReadiness(
  probe,
  {
    timeoutMs = PROXY_READY_TIMEOUT_MS,
    intervalMs = 1000,
    now = () => performance.now(),
    pause = sleep,
  } = {},
) {
  const deadline = now() + timeoutMs;
  let lastError;
  while (now() < deadline) {
    try {
      await probe(Math.ceil(deadline - now()));
      if (now() <= deadline) return;
      break;
    } catch (error) {
      lastError = error;
    }
    const remaining = deadline - now();
    if (remaining > 0) await pause(Math.min(intervalMs, remaining));
  }
  throw new Error(`Proxy did not start within ${timeoutMs} ms`, { cause: lastError });
}

// Run from the isolated upstream's namespace. Every expected SNI/Host pair
// must serve a strictly verified TLS response before security assertions run.
export async function probeTlsHosts(hosts, ca, { request = get } = {}) {
  const results = await Promise.allSettled(
    hosts.map(
      (host) =>
        new Promise((resolve, reject) => {
          const req = request(
            {
              hostname: '127.0.0.1',
              port: 443,
              servername: host,
              headers: { host },
              ca,
              rejectUnauthorized: true,
              signal: AbortSignal.timeout(3000),
            },
            (res) => {
              res.resume();
              if (res.statusCode === 200) resolve();
              else reject(new Error(`HTTP ${res.statusCode}`));
            },
          );
          req.on('error', reject);
        }),
    ),
  );
  const failed = results.flatMap((result, index) =>
    result.status === 'rejected' ? [`${hosts[index]}: ${result.reason}`] : [],
  );
  if (failed.length) throw new Error(`TLS routes not ready: ${failed.join('; ')}`);
}
