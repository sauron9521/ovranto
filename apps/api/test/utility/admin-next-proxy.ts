import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createLoopbackTlsIdentity } from './loopback-tls.js';

export async function startAdminNextProxy(
  upstreamOrigin: string,
  upstreamCertificate: Buffer,
  {
    dnsNames = [],
    persistedTotpForm = false,
  }: {
    dnsNames?: readonly string[];
    persistedTotpForm?: boolean;
  } = {},
) {
  const admin = new URL('../../../admin/', import.meta.url);
  const resolveFromAdmin = createRequire(new URL('package.json', admin));
  const next = resolveFromAdmin.resolve('next/dist/bin/next');
  const { key, cert } = createLoopbackTlsIdentity(dnsNames);
  const scratch = fileURLToPath(new URL('../../../../tmp/', import.meta.url));
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, 'admin-proxy-'));
  const keyPath = join(directory, 'key.pem');
  const certPath = join(directory, 'cert.pem');
  const caPath = join(directory, 'upstream.pem');
  try {
    await Promise.all([
      ...['next.config.ts', 'package.json', 'tsconfig.json', 'postcss.config.mjs', 'src'].map(
        (entry) => cp(new URL(entry, admin), join(directory, entry), { recursive: true }),
      ),
      symlink(
        fileURLToPath(new URL('node_modules', admin)),
        join(directory, 'node_modules'),
        'junction',
      ),
      writeFile(keyPath, key, { mode: 0o600 }),
      writeFile(certPath, cert),
      writeFile(caPath, upstreamCertificate),
    ]);

    if (persistedTotpForm) {
      // Select the prepared form in the disposable app. The checked-in route stays legacy.
      await writeFile(
        join(directory, 'src/app/sign-in/page.tsx'),
        [
          "import { AdminSignInForm } from '@/features/admin-sign-in';",
          'export default function AdminSignInPage() {',
          '  return <AdminSignInForm mode="persisted-totp" />;',
          '}',
        ].join('\n'),
      );
    }

    const child = spawn(
      process.execPath,
      [
        next,
        'dev',
        '--hostname',
        '127.0.0.1',
        '--port',
        '0',
        '--experimental-https',
        '--experimental-https-key',
        keyPath,
        '--experimental-https-cert',
        certPath,
        '--experimental-https-ca',
        caPath,
      ],
      {
        cwd: directory,
        env: {
          ...process.env,
          NODE_ENV: 'development',
          NEXT_TELEMETRY_DISABLED: '1',
          OVRANTO_API_INTERNAL_URL: upstreamOrigin,
          GYM_API_INTERNAL_URL: upstreamOrigin,
          NODE_EXTRA_CA_CERTS: caPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
    const close = async () => {
      child.kill('SIGTERM');
      const forceStop = setTimeout(() => child.kill('SIGKILL'), 5_000);
      try {
        await closed;
      } finally {
        clearTimeout(forceStop);
        await rm(directory, { recursive: true, force: true });
      }
    };

    let stdout = '';
    let stderr = '';
    let startTimeout: ReturnType<typeof setTimeout> | undefined;
    const boundOrigin = new Promise<string>((resolve, reject) => {
      startTimeout = setTimeout(() => reject(new Error('Next.js did not bind in time')), 35_000);
      child.once('error', reject);
      child.once('close', (code) => reject(new Error(`Next.js exited with code ${code}`)));
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout = (stdout + chunk).slice(-8_000);
        const match = /Local:\s+(https:\/\/127\.0\.0\.1:\d+)/.exec(stdout);
        if (match) resolve(match[1]);
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-8_000);
      });
    });
    try {
      const origin = await boundOrigin;
      await request(origin)
        .get('/backend/health/live')
        .ca(cert)
        .timeout({ deadline: 25_000 })
        .expect(200);
      return { origin, certificate: cert, close };
    } catch (error) {
      await close();
      throw new Error(`Admin Next.js proxy could not start\n${stdout}\n${stderr}`, {
        cause: error,
      });
    } finally {
      clearTimeout(startTimeout);
    }
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
