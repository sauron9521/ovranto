import { describe, expect, it, vi } from 'vitest';

import { ReleaseCapabilities } from './release-capabilities.js';
import { ReleaseFlags, type ReleaseContext } from './release-flags.js';

const context: ReleaseContext = {
  environment: 'staging',
  targetingKey: 'synthetic-subject',
  audience: 'internal',
};

describe('effective release capabilities', () => {
  it('does not evaluate a flag for a missing or malformed authenticated account', async () => {
    const authorize = vi.fn().mockResolvedValue(context);
    const isPreviewPanelEnabled = vi.fn().mockResolvedValue(true);
    const capabilities = new ReleaseCapabilities(authorize, { isPreviewPanelEnabled });
    for (const account of [null, '', ' ', ' padded ', 'x'.repeat(129)]) {
      expect(await capabilities.forAuthenticatedAccount(account)).toEqual({
        releasePreviewPanel: false,
      });
    }
    expect(authorize).not.toHaveBeenCalled();
    expect(isPreviewPanelEnabled).not.toHaveBeenCalled();
  });

  it('requires current server authorization even if the flag would be enabled', async () => {
    const authorize = vi.fn().mockResolvedValue(null);
    const isPreviewPanelEnabled = vi.fn().mockResolvedValue(true);
    const capabilities = new ReleaseCapabilities(authorize, { isPreviewPanelEnabled });
    expect(await capabilities.forAuthenticatedAccount('account-a')).toEqual({
      releasePreviewPanel: false,
    });
    expect(authorize).toHaveBeenCalledExactlyOnceWith('account-a');
    expect(isPreviewPanelEnabled).not.toHaveBeenCalled();
  });

  it('returns only the effective presentation hint for an authorized account', async () => {
    const authorize = vi.fn().mockResolvedValue(context);
    const isPreviewPanelEnabled = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const capabilities = new ReleaseCapabilities(authorize, { isPreviewPanelEnabled });
    expect(await capabilities.forAuthenticatedAccount('account-a')).toEqual({
      releasePreviewPanel: true,
    });
    expect(await capabilities.forAuthenticatedAccount('account-b')).toEqual({
      releasePreviewPanel: false,
    });
    expect(isPreviewPanelEnabled).toHaveBeenCalledWith(context);
    expect(authorize.mock.calls).toEqual([['account-a'], ['account-b']]);
  });

  it('fails closed when authorization or flag evaluation is unavailable', async () => {
    const authorize = vi
      .fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue(context);
    const isPreviewPanelEnabled = vi.fn().mockRejectedValue(new Error('unavailable'));
    const capabilities = new ReleaseCapabilities(authorize, { isPreviewPanelEnabled });
    expect(await capabilities.forAuthenticatedAccount('account-a')).toEqual({
      releasePreviewPanel: false,
    });
    expect(isPreviewPanelEnabled).not.toHaveBeenCalled();
    expect(await capabilities.forAuthenticatedAccount('account-a')).toEqual({
      releasePreviewPanel: false,
    });
  });

  it('composes authorization with the staging-only flag policy', async () => {
    const getBooleanDetails = vi.fn().mockResolvedValue({ value: true });
    const flags = new ReleaseFlags(
      { getBooleanDetails } as ConstructorParameters<typeof ReleaseFlags>[0],
      () => Date.parse('2026-12-24T12:00:00Z'),
    );
    const authorize = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...context, environment: 'production' })
      .mockResolvedValueOnce(context);
    const capabilities = new ReleaseCapabilities(authorize, flags);
    expect(await capabilities.forAuthenticatedAccount('denied')).toEqual({
      releasePreviewPanel: false,
    });
    expect(await capabilities.forAuthenticatedAccount('production')).toEqual({
      releasePreviewPanel: false,
    });
    expect(getBooleanDetails).not.toHaveBeenCalled();
    expect(await capabilities.forAuthenticatedAccount('staging')).toEqual({
      releasePreviewPanel: true,
    });
    expect(getBooleanDetails).toHaveBeenCalledOnce();
  });

  it('rechecks authorization on each request after revocation', async () => {
    const authorize = vi.fn().mockResolvedValueOnce(context).mockResolvedValueOnce(null);
    const isPreviewPanelEnabled = vi.fn().mockResolvedValue(true);
    const capabilities = new ReleaseCapabilities(authorize, { isPreviewPanelEnabled });
    expect(await capabilities.forAuthenticatedAccount('account-a')).toEqual({
      releasePreviewPanel: true,
    });
    expect(await capabilities.forAuthenticatedAccount('account-a')).toEqual({
      releasePreviewPanel: false,
    });
    expect(isPreviewPanelEnabled).toHaveBeenCalledOnce();
  });
});
