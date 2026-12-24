import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';

import { OpenFeature, TypedInMemoryProvider } from '@openfeature/server-sdk';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { RELEASE_PREVIEW_FLAG, ReleaseFlags, type ReleaseContext } from './release-flags.js';

const now = () => Date.parse('2026-12-24T12:00:00Z');
const context: ReleaseContext = {
  environment: 'staging',
  targetingKey: 'synthetic-subject-a',
  audience: 'internal',
};

type Mode = 'disabled' | 'internal' | 'selected' | 'beta' | 'percentage' | 'all';
let domain = 0;

// Test fixture only. Production targeting belongs to the selected provider.
async function replica(mode: Mode) {
  const provider = new TypedInMemoryProvider({
    [RELEASE_PREVIEW_FLAG.key]: {
      variants: { on: true, off: false },
      defaultVariant: 'off',
      disabled: false,
      contextEvaluator: (ctx) => {
        if (mode === 'all') return 'on';
        if (mode === 'percentage') {
          const hash = createHash('sha256')
            .update(ctx?.targetingKey ?? '')
            .digest();
          return hash.readUInt32BE(0) % 100 < 25 ? 'on' : 'off';
        }
        return mode !== 'disabled' && ctx?.audience === mode ? 'on' : 'off';
      },
    },
  });
  const name = 'ff02-test-' + ++domain;
  await OpenFeature.setProviderAndWait(name, provider);
  return new ReleaseFlags(OpenFeature.getClient(name), now);
}

afterAll(async () => {
  await OpenFeature.close();
});

describe('release preview pilot', () => {
  it.each([
    ['disabled', 'internal', false],
    ['internal', 'internal', true],
    ['internal', 'beta', false],
    ['selected', 'selected', true],
    ['beta', 'beta', true],
    ['all', 'general', true],
  ] as const)('evaluates %s for %s', async (mode, audience, expected) => {
    const flags = await replica(mode);
    expect(await flags.isPreviewPanelEnabled({ ...context, audience })).toBe(expected);
  });

  it('keeps percentage cohorts stable across replicas and concurrent requests', async () => {
    const [first, second] = await Promise.all([replica('percentage'), replica('percentage')]);
    const subjects = Array.from({ length: 100 }, (_, index) => ({
      ...context,
      targetingKey: 'synthetic-' + index,
    }));
    const a = await Promise.all(subjects.map((subject) => first.isPreviewPanelEnabled(subject)));
    const b = await Promise.all(subjects.map((subject) => second.isPreviewPanelEnabled(subject)));
    expect(a).toEqual(b);
    expect(a).toContain(true);
    expect(a).toContain(false);
  });

  it('evaluates the same synthetic cohorts in two independent Node processes', async () => {
    const source = new URL('./release-flags.ts', import.meta.url).href;
    const script = `
      import { createHash } from 'node:crypto';
      import { OpenFeature, TypedInMemoryProvider } from '@openfeature/server-sdk';
      import { ReleaseFlags, RELEASE_PREVIEW_FLAG } from ${JSON.stringify(source)};
      await OpenFeature.setProviderAndWait(new TypedInMemoryProvider({
        [RELEASE_PREVIEW_FLAG.key]: {
          variants: { on: true, off: false }, defaultVariant: 'off', disabled: false,
          contextEvaluator: (ctx) => {
            const hash = createHash('sha256').update(ctx?.targetingKey ?? '').digest();
            return hash.readUInt32BE(0) % 100 < 25 ? 'on' : 'off';
          },
        },
      }));
      const flags = new ReleaseFlags(OpenFeature.getClient(), () => Date.parse('2026-12-24T12:00:00Z'));
      const values = await Promise.all(Array.from({ length: 100 }, (_, index) =>
        flags.isPreviewPanelEnabled({
          environment: 'staging', targetingKey: 'synthetic-' + index, audience: 'beta',
        }),
      ));
      await OpenFeature.close();
      process.stdout.write(JSON.stringify(values));
    `;
    const execute = promisify(execFile);
    const run = () =>
      execute(process.execPath, ['--input-type=module', '--eval', script], { timeout: 5000 });
    const [first, second] = await Promise.all([run(), run()]);
    const values: boolean[] = JSON.parse(first.stdout);
    expect(values).toEqual(JSON.parse(second.stdout));
    expect(values).toContain(true);
    expect(values).toContain(false);
  });

  it('isolates concurrent audience contexts', async () => {
    const flags = await replica('internal');
    const results = await Promise.all([
      flags.isPreviewPanelEnabled(context),
      flags.isPreviewPanelEnabled({ ...context, audience: 'general' }),
    ]);
    expect(results).toEqual([true, false]);
  });

  it('rejects invalid contexts, other environments and expired flags before evaluation', async () => {
    const getBooleanDetails = vi.fn();
    const client = { getBooleanDetails } as ConstructorParameters<typeof ReleaseFlags>[0];
    const flags = new ReleaseFlags(client, now);
    for (const invalid of [
      { ...context, targetingKey: ' ' },
      { ...context, targetingKey: ' padded ' },
      { ...context, targetingKey: 'x'.repeat(129) },
      { ...context, audience: 'unknown' },
      { ...context, environment: 'production' },
      { ...context, environment: 'development' },
    ]) {
      expect(await flags.isPreviewPanelEnabled(invalid as ReleaseContext)).toBe(false);
    }
    const expired = new ReleaseFlags(client, () => Date.parse(RELEASE_PREVIEW_FLAG.expiresAt));
    expect(await expired.isPreviewPanelEnabled(context)).toBe(false);
    expect(getBooleanDetails).not.toHaveBeenCalled();
  });

  it('returns the safe default when a provider does not respond', async () => {
    vi.useFakeTimers();
    try {
      const getBooleanDetails = vi.fn(() => new Promise(() => undefined));
      const flags = new ReleaseFlags(
        { getBooleanDetails } as ConstructorParameters<typeof ReleaseFlags>[0],
        now,
      );
      const result = flags.isPreviewPanelEnabled(context);
      await vi.advanceTimersByTimeAsync(250);
      expect(await result).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails closed for errors, stale results and provider outages', async () => {
    const getBooleanDetails = vi.fn();
    const flags = new ReleaseFlags(
      { getBooleanDetails } as ConstructorParameters<typeof ReleaseFlags>[0],
      now,
    );
    getBooleanDetails.mockResolvedValueOnce({ value: true, reason: 'STALE' });
    getBooleanDetails.mockResolvedValueOnce({ value: true, errorCode: 'GENERAL' });
    getBooleanDetails.mockRejectedValueOnce(new Error('provider unavailable'));
    expect(await flags.isPreviewPanelEnabled(context)).toBe(false);
    expect(await flags.isPreviewPanelEnabled(context)).toBe(false);
    expect(await flags.isPreviewPanelEnabled(context)).toBe(false);
  });
});
