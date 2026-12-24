import type { Client } from '@openfeature/server-sdk';

/** A staging-only presentation pilot. No live route consumes this registry. */
export const RELEASE_PREVIEW_FLAG = {
  key: 'release-preview-panel',
  owner: 'release-management',
  defaultValue: false,
  expiresAt: '2027-02-01T00:00:00Z',
  trackingIssue: 1001,
} as const;

export type ReleaseAudience = 'internal' | 'selected' | 'beta' | 'general';
export type ReleaseContext = Readonly<{
  environment: 'development' | 'staging' | 'production';
  // Both values must be derived by the server after authentication.
  targetingKey: string;
  audience: ReleaseAudience;
}>;

const audiences: ReadonlySet<string> = new Set(['internal', 'selected', 'beta', 'general']);

/** Evaluate presentation only. Authorization and operational gates remain independent. */
export class ReleaseFlags {
  private readonly client: Pick<Client, 'getBooleanDetails'>;
  private readonly now: () => number;

  constructor(client: Pick<Client, 'getBooleanDetails'>, now: () => number = Date.now) {
    this.client = client;
    this.now = now;
  }

  async isPreviewPanelEnabled(context: ReleaseContext): Promise<boolean> {
    const fallback = RELEASE_PREVIEW_FLAG.defaultValue;
    const timestamp = this.now();
    if (
      !context ||
      context.environment !== 'staging' ||
      typeof context.targetingKey !== 'string' ||
      !context.targetingKey.trim() ||
      context.targetingKey !== context.targetingKey.trim() ||
      context.targetingKey.length > 128 ||
      !audiences.has(context.audience) ||
      !Number.isFinite(timestamp) ||
      timestamp >= Date.parse(RELEASE_PREVIEW_FLAG.expiresAt)
    ) {
      return fallback;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 250);
      });
      const result = await Promise.race([
        this.client.getBooleanDetails(RELEASE_PREVIEW_FLAG.key, fallback, {
          targetingKey: context.targetingKey,
          audience: context.audience,
        }),
        timeout,
      ]);
      if (!result || result.errorCode || result.reason === 'ERROR' || result.reason === 'STALE')
        return fallback;
      return result.value === true;
    } catch {
      return fallback;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
