// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TemplateShareGrant,
  TemplateIssuedShares,
} from '../src/features/workout-templates/ui/template-sharing';
import {
  grantTemplateShare,
  revokeTemplateShare,
  type ShareWriteResult,
} from '../src/features/workout-templates/lib/write-template-share';
import { fieldsForSet } from '../src/shared/lib/program-draft-set';
import type { TemplateSnapshot } from '../src/shared/lib/template-editor';

vi.mock('next-intl', () => ({ useLocale: () => 'en' }));
vi.mock('../src/features/workout-templates/lib/write-template-share', () => ({
  grantTemplateShare: vi.fn(),
  revokeTemplateShare: vi.fn(),
}));
const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const trainerId = uuid(1),
  athleteId = uuid(2),
  relationshipId = uuid(3),
  templateId = uuid(4),
  id = uuid(5),
  revision = 'a'.repeat(64),
  timestamp = '2026-12-06T10:00:00.000Z';
const client = { id: relationshipId, athleteId, email: 'athlete@example.test' };
const receipt = {
  id,
  templateId,
  relationshipId,
  trainerId,
  athleteId,
  revision,
  grantedAt: timestamp,
  revokedAt: null,
  revokedById: null,
};
const revoked = { ...receipt, revokedAt: '2026-12-06T11:00:00.000Z', revokedById: trainerId };
const snapshot: TemplateSnapshot = {
  summary: {
    id: templateId,
    folderId: null,
    title: 'Strength',
    notes: null,
    sortOrder: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    archivedAt: null,
  },
  revision,
  draft: {
    title: 'Strength',
    notes: '',
    exercises: [
      {
        key: uuid(6),
        exerciseId: uuid(7),
        name: 'Bench',
        notes: '',
        sets: [{ key: uuid(8), fields: { ...fieldsForSet(), plannedReps: '8' } }],
      },
    ],
  },
};
function mountGrant() {
  render(<TemplateShareGrant snapshot={snapshot} trainerId={trainerId} client={client} />);
}
describe('Template share UI', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  it('confirms recipient and prevents duplicate grants', async () => {
    let resolve!: (result: ShareWriteResult) => void;
    vi.mocked(grantTemplateShare).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    mountGrant();
    const button = screen.getByRole('button', { name: 'Share template' });
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(button);
    expect(grantTemplateShare).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(grantTemplateShare).toHaveBeenCalledExactlyOnceWith(
      trainerId,
      templateId,
      revision,
      client,
    );
    await act(async () => resolve({ kind: 'saved', receipt }));
    expect(screen.getByRole('status').textContent).toBe('Share granted.');
    expect(
      (screen.getByRole('button', { name: 'Share template' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByRole('link', { name: 'Issued shares' }).getAttribute('href')).toBe(
      '/workspace/templates/shares',
    );
  });
  it.each(['conflict', 'uncertain'] as const)('requires reconciliation after %s', async (kind) => {
    vi.mocked(grantTemplateShare).mockResolvedValueOnce({ kind });
    mountGrant();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Share template' }));
    });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Share template' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByRole('link', { name: 'Issued shares' })).toBeTruthy();
  });
  it('hides selected identity after authorization denial', async () => {
    vi.mocked(grantTemplateShare).mockResolvedValueOnce({ kind: 'forbidden' });
    mountGrant();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Share template' }));
    });
    expect(screen.queryByText(client.email)).toBeNull();
  });
  it('labels unrevoked status without promising active access, and revokes only once', async () => {
    let resolve!: (result: ShareWriteResult) => void;
    vi.mocked(revokeTemplateShare).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    render(<TemplateIssuedShares initial={[receipt]} trainerId={trainerId} />);
    expect(screen.getByRole('heading', { name: 'Not revoked' })).toBeTruthy();
    expect(screen.getByText(/Not revoked does not guarantee access/)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Revoke share' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(revokeTemplateShare).toHaveBeenCalledExactlyOnceWith(trainerId, receipt);
    await act(async () => resolve({ kind: 'saved', receipt: revoked }));
    expect(screen.getByRole('heading', { name: 'Revoked' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Revoke share' })).toBeNull();
  });
  it('locks further revocations after uncertainty', async () => {
    vi.mocked(revokeTemplateShare).mockResolvedValueOnce({ kind: 'uncertain' });
    render(<TemplateIssuedShares initial={[receipt]} trainerId={trainerId} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revoke share' }));
    });
    expect(
      (screen.getByRole('button', { name: 'Revoke share' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByRole('button', { name: 'Reload data' })).toBeTruthy();
  });
  it('hides private receipts after authorization denial', async () => {
    vi.mocked(revokeTemplateShare).mockResolvedValueOnce({ kind: 'unauthenticated' });
    render(<TemplateIssuedShares initial={[receipt]} trainerId={trainerId} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revoke share' }));
    });
    expect(screen.queryByText(id)).toBeNull();
  });
});
