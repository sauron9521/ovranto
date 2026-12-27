import { describe, expect, it, vi } from 'vitest';

import {
  createTrainerDraft,
  validateTrainerDraft,
} from '../src/features/training-programs/lib/create-trainer-draft';

const programId = '123e4567-e89b-42d3-a456-426614174000';
const trainerId = '123e4567-e89b-42d3-a456-426614174001';
const versionId = '123e4567-e89b-42d3-a456-426614174002';
const body = { title: 'Starter', description: 'Simple plan', durationWeeks: 4 };
const saved = {
  id: programId,
  trainerId,
  status: 'DRAFT',
  versions: [{ ...body, id: versionId, version: 1, status: 'DRAFT', publishedAt: null }],
};

describe('Trainer draft creation', () => {
  it('trims fields, omits empty optionals, and validates API limits', () => {
    expect(
      validateTrainerDraft({ title: ' Starter ', description: ' ', durationWeeks: '' }),
    ).toEqual({
      errors: {},
      body: { title: 'Starter' },
    });
    for (const durationWeeks of ['0', '53', '1.5', '1e1']) {
      expect(
        validateTrainerDraft({
          title: ' ',
          description: 'a'.repeat(5001),
          durationWeeks,
        }).errors,
      ).toEqual({ title: true, description: true, durationWeeks: true });
    }
  });

  it('confirms a matching persisted draft from one same-origin versioned POST', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(saved, { status: 201 }));
    await expect(createTrainerDraft(body, send)).resolves.toEqual({ kind: 'created', programId });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/training-programs',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        body: JSON.stringify(body),
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it.each([
    { ...saved, trainerId: undefined },
    { ...saved, trainerId: 'not-a-uuid' },
    { ...saved, versions: [{ ...saved.versions[0], id: undefined }] },
    { ...saved, versions: [{ ...saved.versions[0], id: 'not-a-uuid' }] },
    { ...saved, versions: [{ ...saved.versions[0], publishedAt: undefined }] },
    { ...saved, versions: [{ ...saved.versions[0], publishedAt: '2026-12-27T10:00:00Z' }] },
  ])('does not acknowledge an incomplete or inconsistent draft receipt', async (payload) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload, { status: 201 }));
    await expect(createTrainerDraft(body, send)).resolves.toEqual({ kind: 'uncertain' });
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [409, 'invalid'],
    [429, 'rate_limited'],
    [503, 'uncertain'],
  ] as const)('never repeats HTTP %i', async (status, kind) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    await expect(createTrainerDraft(body, send)).resolves.toEqual({ kind });
    expect(send).toHaveBeenCalledOnce();
  });

  it('treats incomplete confirmations and transport loss as uncertain', async () => {
    const rejected = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('connection lost'));
    await expect(createTrainerDraft(body, rejected)).resolves.toEqual({ kind: 'uncertain' });
    expect(rejected).toHaveBeenCalledOnce();
    const malformed = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          ...saved,
          versions: [{ ...saved.versions[0], durationWeeks: 5 }],
        },
        { status: 201 },
      ),
    );
    await expect(createTrainerDraft(body, malformed)).resolves.toEqual({ kind: 'uncertain' });
    expect(malformed).toHaveBeenCalledOnce();
  });
});
