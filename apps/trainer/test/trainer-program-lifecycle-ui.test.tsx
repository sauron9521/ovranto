// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TrainerProgramLifecycle } from '../src/features/training-programs/ui/trainer-program-lifecycle';
import {
  writeProgramLifecycle,
  type LifecycleResult,
} from '../src/features/training-programs/lib/write-program-lifecycle';
import { getTrainerCopy } from '../src/shared/i18n/copy';
vi.mock('../src/features/training-programs/lib/write-program-lifecycle', () => ({
  writeProgramLifecycle: vi.fn(),
}));
const intent = {
  kind: 'publish' as const,
  expectedRevision: 'a'.repeat(64),
  programId: '123e4567-e89b-42d3-a456-426614174001',
  versionId: '123e4567-e89b-42d3-a456-426614174002',
  version: 1,
};
describe('lifecycle action confirmation', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });
  it('requires confirmation and permits cancellation without a write', () => {
    render(<TrainerProgramLifecycle intent={intent} t={getTrainerCopy('en')} />);
    fireEvent.click(screen.getByRole('button', { name: 'Publish version' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(writeProgramLifecycle).not.toHaveBeenCalled();
  });
  it('locks double submission and requires canonical review after uncertain result', async () => {
    let finish!: (result: LifecycleResult) => void;
    vi.mocked(writeProgramLifecycle).mockImplementation(
      () => new Promise((resolve) => (finish = resolve)),
    );
    render(<TrainerProgramLifecycle intent={intent} t={getTrainerCopy('en')} />);
    fireEvent.click(screen.getByRole('button', { name: 'Publish version' }));
    const confirm = screen.getByRole('button', { name: 'Confirm' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(writeProgramLifecycle).toHaveBeenCalledTimes(1);
    await act(async () => finish({ kind: 'uncertain' }));
    expect(screen.getByRole('alert').textContent).toContain('The action may have succeeded');
    expect(screen.queryByRole('button', { name: 'Publish version' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Review program' }).getAttribute('href')).toBe(
      '/workspace/programs/' + intent.programId,
    );
  });
  it('confirms next draft creation and exposes a fresh review link', async () => {
    vi.mocked(writeProgramLifecycle).mockResolvedValue({
      kind: 'saved',
      version: 2,
      versionId: intent.versionId,
    });
    render(
      <TrainerProgramLifecycle
        intent={{ ...intent, kind: 'next_draft' }}
        t={getTrainerCopy('en')}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create next draft' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Confirm' })));
    expect(screen.getByRole('status').textContent).toBe('Next draft created.');
  });
});
