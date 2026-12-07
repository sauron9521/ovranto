import { createHash, X509Certificate } from 'node:crypto';
import { createRequire } from 'node:module';

/** Use the Admin workspace's pinned Playwright and trust only the fixture key. */
export function launchAdminChromium(certificate: Buffer) {
  const resolveFromAdmin = createRequire(new URL('../../../admin/package.json', import.meta.url));
  const { chromium } = resolveFromAdmin('@playwright/test') as typeof import('@playwright/test');
  const key = new X509Certificate(certificate).publicKey.export({ type: 'spki', format: 'der' });
  const fingerprint = createHash('sha256').update(key).digest('base64');
  return chromium.launch({
    executablePath: process.env.ADMIN_E2E_CHROME_PATH,
    args: ['--no-proxy-server', `--ignore-certificate-errors-spki-list=${fingerprint}`],
  });
}
