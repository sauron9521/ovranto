import type { ReleaseContext, ReleaseFlags } from './release-flags.js';

/** Presentation hints only. These values never authorize an API operation. */
export type EffectiveReleaseCapabilities = Readonly<{
  releasePreviewPanel: boolean;
}>;

/**
 * Resolves current authorization and audience from the authenticated account
 * on the server. Return null for an ineligible or unauthorized account.
 * Never populate this result from client-supplied roles or targeting metadata.
 */
export type ReleasePreviewAuthorizer = (accountId: string) => Promise<ReleaseContext | null>;

/** Internal projection. A future HTTP adapter must authenticate the account first. */
export class ReleaseCapabilities {
  private readonly authorize: ReleasePreviewAuthorizer;
  private readonly flags: Pick<ReleaseFlags, 'isPreviewPanelEnabled'>;

  constructor(
    authorize: ReleasePreviewAuthorizer,
    flags: Pick<ReleaseFlags, 'isPreviewPanelEnabled'>,
  ) {
    this.authorize = authorize;
    this.flags = flags;
  }

  async forAuthenticatedAccount(accountId: string | null): Promise<EffectiveReleaseCapabilities> {
    const denied = { releasePreviewPanel: false } as const;
    if (
      typeof accountId !== 'string' ||
      !accountId ||
      accountId !== accountId.trim() ||
      accountId.length > 128
    )
      return denied;

    try {
      const context = await this.authorize(accountId);
      if (!context) return denied;
      const enabled = await this.flags.isPreviewPanelEnabled(context);
      return { releasePreviewPanel: enabled === true };
    } catch {
      return denied;
    }
  }
}
