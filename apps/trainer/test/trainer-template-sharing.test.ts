import { describe, expect, it, vi } from 'vitest';
import { parseTemplateSnapshot } from '../src/shared/lib/template-editor';
import { parseShare, canShareTemplate } from '../src/shared/lib/template-share';
import {
  loadTemplateShareChoice,
  loadIssuedTemplateShares,
} from '../src/shared/api/trainer-template-sharing';
import {
  grantTemplateShare,
  revokeTemplateShare,
} from '../src/features/workout-templates/lib/write-template-share';

const uuid = (n: number) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const trainerId = uuid(1),
  athleteId = uuid(2),
  relationshipId = uuid(3),
  templateId = uuid(4),
  id = uuid(5),
  revision = 'a'.repeat(64);
const timestamp = '2026-12-06T10:00:00.000Z';
const template = {
  id: templateId,
  folderId: null,
  title: 'Strength',
  notes: null,
  sortOrder: 0,
  createdAt: timestamp,
  updatedAt: timestamp,
  archivedAt: null,
  exercises: [
    {
      id: uuid(6),
      exerciseId: uuid(7),
      exerciseNameSnapshot: 'Bench',
      exerciseTypeSnapshot: 'STRENGTH',
      sortOrder: 0,
      notes: null,
      sets: [
        {
          id: uuid(8),
          setNumber: 1,
          setType: 'WORKING',
          plannedReps: 8,
          plannedWeightKg: '62.5',
          plannedDurationSeconds: null,
          plannedDistanceMeters: null,
          restSeconds: 0,
          targetRpe: null,
          targetRir: 0,
          notes: null,
        },
      ],
    },
  ],
};
const snapshot = parseTemplateSnapshot({ revision, template })!;
const relation = {
  id: relationshipId,
  trainerId,
  athleteId,
  status: 'ACTIVE',
  trainer: { id: trainerId, email: 'trainer@example.test', role: 'ATHLETE' },
  athlete: { id: athleteId, email: 'athlete@example.test', role: 'ATHLETE' },
};
const client = { id: relationshipId, athleteId, email: relation.athlete.email };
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
const origin = 'https://trainer-api.internal.test',
  cookie = '__Host-sid=opaque';
const page = (data: unknown[], take: number) => ({
  data,
  meta: { total: data.length, skip: 0, take, totalPages: data.length ? 1 : 0 },
});
function choiceReads() {
  return vi
    .fn<typeof fetch>()
    .mockImplementationOnce(async () => Response.json({ id: trainerId }))
    .mockImplementationOnce(async () => Response.json({ revision, template }));
}

describe('Share review and scoped reads', () => {
  it('requires complete active content', () => {
    expect(canShareTemplate(snapshot)).toBe(true);
    expect(
      canShareTemplate({ ...snapshot, summary: { ...snapshot.summary, archivedAt: timestamp } }),
    ).toBe(false);
    expect(canShareTemplate({ ...snapshot, draft: { ...snapshot.draft, exercises: [] } })).toBe(
      false,
    );
  });
  it('loads owned reviewed source before client identities and rechecks selected active relation', async () => {
    const send = choiceReads()
      .mockImplementationOnce(async () => Response.json(page([relation], 8)))
      .mockImplementationOnce(async () => Response.json(relation));
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, send),
    ).toEqual({
      kind: 'ready',
      snapshot,
      trainerId,
      clients: { data: [client], total: 1, totalPages: 1 },
      selection: client,
      selectionUnavailable: false,
    });
    expect(send.mock.calls.map((call) => new Request(call[0]).url)).toEqual([
      origin + '/v1/users/me',
      origin + '/v1/workout-templates/' + templateId,
      origin + '/v1/trainer-athletes?page=1&limit=8&status=ACTIVE&scope=trainer',
      origin + '/v1/trainer-athletes/' + relationshipId,
    ]);
    for (const call of send.mock.calls) {
      const req = new Request(call[0]);
      expect(req.cache).toBe('no-store');
      expect(req.redirect).toBe('error');
      expect(req.headers.get('cookie')).toBe(cookie);
    }
  });
  it('uses the live capability account for both share recipient and issued receipt reads', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ revision, template }))
      .mockResolvedValueOnce(Response.json(page([relation], 8)))
      .mockResolvedValueOnce(Response.json(relation))
      .mockResolvedValueOnce(Response.json(page([receipt], 20)));
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, send, trainerId),
    ).toMatchObject({ kind: 'ready', trainerId, selection: client });
    expect(await loadIssuedTemplateShares(cookie, 1, origin, send, trainerId)).toMatchObject({
      kind: 'ready',
      trainerId,
    });
    expect(send.mock.calls.map(([input]) => new URL(new Request(input).url).pathname)).toEqual([
      '/v1/workout-templates/' + templateId,
      '/v1/trainer-athletes',
      '/v1/trainer-athletes/' + relationshipId,
      '/v1/template-shares',
    ]);
  });

  it('denies foreign capability-scoped recipient and receipt projections without a fallback', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ revision, template }))
      .mockResolvedValueOnce(Response.json(page([relation], 8)))
      .mockResolvedValueOnce(Response.json(page([receipt], 20)));
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, send, uuid(99)),
    ).toEqual({ kind: 'unavailable' });
    expect(await loadIssuedTemplateShares(cookie, 1, origin, send, uuid(99))).toEqual({
      kind: 'unavailable',
    });
    expect(send.mock.calls.map(([input]) => new URL(new Request(input).url).pathname)).toEqual([
      '/v1/workout-templates/' + templateId,
      '/v1/trainer-athletes',
      '/v1/template-shares',
    ]);
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, send, 'bad'),
    ).toEqual({ kind: 'unavailable' });
    expect(await loadIssuedTemplateShares(cookie, 1, origin, send, 'bad')).toEqual({
      kind: 'unavailable',
    });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('never loads clients for a missing or archived template', async () => {
    const denied = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 }));
    expect(
      await loadTemplateShareChoice(
        cookie,
        templateId,
        1,
        relationshipId,
        origin,
        denied,
        trainerId,
      ),
    ).toEqual({ kind: 'not_found' });
    expect(denied).toHaveBeenCalledTimes(1);
    const archived = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json({ id: trainerId }))
      .mockImplementationOnce(async () =>
        Response.json({ revision, template: { ...template, archivedAt: timestamp } }),
      );
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, archived),
    ).toEqual({ kind: 'ineligible' });
    expect(archived).toHaveBeenCalledTimes(2);
  });
  it('does not look up a supplied relationship outside the current page', async () => {
    const send = choiceReads().mockImplementationOnce(async () =>
      Response.json(page([relation], 8)),
    );
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, uuid(99), origin, send),
    ).toMatchObject({ kind: 'ready', selection: null, selectionUnavailable: true });
    expect(send).toHaveBeenCalledTimes(3);
  });
  it.each([
    { ...relation, trainerId: uuid(99) },
    { ...relation, status: 'TERMINATED' },
    { ...relation, athlete: { ...relation.athlete, id: uuid(99) } },
    { ...relation, athlete: { ...relation.athlete, role: 'ADMIN' } },
  ])('fails closed for invalid or wrong-scope client %#', async (row) => {
    const send = choiceReads().mockImplementationOnce(async () => Response.json(page([row], 8)));
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, send),
    ).toEqual({ kind: 'unavailable' });
  });
  it.each([
    ['missing nested trainer', { ...relation, trainer: undefined }],
    ['foreign nested trainer', { ...relation, trainer: { ...relation.trainer, id: uuid(99) } }],
    [
      'non-string athlete role',
      { ...relation, athlete: { ...relation.athlete, role: ['ATHLETE'] } },
    ],
    [
      'case-variant self relationship',
      {
        ...relation,
        athleteId: trainerId.toUpperCase(),
        athlete: { ...relation.athlete, id: trainerId.toUpperCase() },
      },
    ],
  ])('rejects the whole recipient page before detail read: %s', async (_label, row) => {
    const send = choiceReads().mockImplementationOnce(async () => Response.json(page([row], 8)));
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, send),
    ).toEqual({ kind: 'unavailable' });
    expect(send).toHaveBeenCalledTimes(3);
  });
  it.each([athleteId, athleteId.toUpperCase()])(
    'rejects two active relationships for the same athlete %s',
    async (duplicate) => {
      const send = choiceReads().mockImplementationOnce(async () =>
        Response.json(
          page(
            [
              relation,
              {
                ...relation,
                id: uuid(99),
                athleteId: duplicate,
                athlete: { ...relation.athlete, id: duplicate },
              },
            ],
            8,
          ),
        ),
      );
      expect(
        await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, send),
      ).toEqual({ kind: 'unavailable' });
      expect(send).toHaveBeenCalledTimes(3);
    },
  );
  it('allows distinct active athletes, including a dual-capability account', async () => {
    const secondAthlete = uuid(98);
    const secondRelation = {
      ...relation,
      id: uuid(99),
      athleteId: secondAthlete,
      athlete: { id: secondAthlete, email: 'other@example.test', role: 'TRAINER' },
    };
    const send = choiceReads()
      .mockImplementationOnce(async () => Response.json(page([relation, secondRelation], 8)))
      .mockImplementationOnce(async () => Response.json(secondRelation));
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, secondRelation.id, origin, send),
    ).toMatchObject({
      kind: 'ready',
      selection: { id: secondRelation.id, athleteId: secondAthlete },
      clients: { total: 2 },
      selectionUnavailable: false,
    });
    expect(send).toHaveBeenCalledTimes(4);
  });
  it('rejects inconsistent nested trainer from the fresh selected relationship', async () => {
    const send = choiceReads()
      .mockImplementationOnce(async () => Response.json(page([relation], 8)))
      .mockImplementationOnce(async () =>
        Response.json({ ...relation, trainer: { ...relation.trainer, id: uuid(99) } }),
      );
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, send),
    ).toEqual({ kind: 'unavailable' });
    expect(send).toHaveBeenCalledTimes(4);
  });
  it('discards partial results when chosen relationship changes or becomes inaccessible', async () => {
    const send = choiceReads()
      .mockImplementationOnce(async () => Response.json(page([relation], 8)))
      .mockImplementationOnce(async () => new Response(null, { status: 404 }));
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, send),
    ).toEqual({ kind: 'not_found' });
    const changed = choiceReads()
      .mockImplementationOnce(async () => Response.json(page([relation], 8)))
      .mockImplementationOnce(async () =>
        Response.json({
          ...relation,
          athlete: { ...relation.athlete, email: 'different@example.test' },
        }),
      );
    expect(
      await loadTemplateShareChoice(cookie, templateId, 1, relationshipId, origin, changed),
    ).toEqual({ kind: 'unavailable' });
  });
  it('lists only issued receipts and fails closed on foreign rows', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json({ id: trainerId }))
      .mockImplementationOnce(async () => Response.json(page([receipt], 20)));
    expect(await loadIssuedTemplateShares(cookie, 1, origin, send)).toEqual({
      kind: 'ready',
      trainerId,
      receipts: { data: [receipt], total: 1, totalPages: 1 },
    });
    expect(new Request(send.mock.calls[1]![0]).url).toBe(
      origin + '/v1/template-shares?direction=issued&page=1&limit=20',
    );
    const foreign = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json({ id: trainerId }))
      .mockImplementationOnce(async () =>
        Response.json(page([{ ...receipt, trainerId: uuid(99) }], 20)),
      );
    expect(await loadIssuedTemplateShares(cookie, 1, origin, foreign)).toEqual({
      kind: 'unavailable',
    });
  });
  it.each([
    ['duplicate open pair', [{ ...receipt, id: uuid(99), revision: 'b'.repeat(64) }, receipt]],
    [
      'case-variant open pair',
      [
        receipt,
        {
          ...receipt,
          id: uuid(99),
          templateId: templateId.toUpperCase(),
          relationshipId: relationshipId.toUpperCase(),
        },
      ],
    ],
    [
      'relationship points to different athlete',
      [receipt, { ...receipt, id: uuid(99), athleteId: uuid(98), templateId: uuid(97) }],
    ],
  ])('rejects issued history with %s', async (_label, rows) => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json({ id: trainerId }))
      .mockImplementationOnce(async () => Response.json(page(rows as unknown[], 20)));
    expect(await loadIssuedTemplateShares(cookie, 1, origin, send)).toEqual({
      kind: 'unavailable',
    });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('preserves revoked receipts and regrant history', async () => {
    const rows = [
      receipt,
      { ...revoked, id: uuid(99) },
      { ...receipt, id: uuid(98), athleteId: uuid(97), relationshipId: uuid(96) },
    ];
    const send = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json({ id: trainerId }))
      .mockImplementationOnce(async () => Response.json(page(rows, 20)));
    expect(await loadIssuedTemplateShares(cookie, 1, origin, send)).toEqual({
      kind: 'ready',
      trainerId,
      receipts: { data: rows, total: 3, totalPages: 1 },
    });
  });
  it('validates receipt audit timestamps and immutable identity', () => {
    expect(parseShare(receipt)).toEqual(receipt);
    expect(parseShare({ ...receipt, athleteId: trainerId.toUpperCase() })).toBeNull();
    expect(parseShare(revoked)).toEqual(revoked);
    expect(parseShare({ ...receipt, revokedById: trainerId })).toBeNull();
    expect(parseShare({ ...revoked, revokedAt: '2025-01-01T00:00:00.000Z' })).toBeNull();
    expect(parseShare({ ...receipt, revision: 'invalid' })).toBeNull();
  });
});
describe('Share writes', () => {
  it('does not send a grant to a case-variant self recipient', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(receipt, { status: 201 }));
    expect(
      await grantTemplateShare(
        trainerId,
        templateId,
        revision,
        { ...client, athleteId: trainerId.toUpperCase() },
        send,
      ),
    ).toEqual({ kind: 'invalid' });
    expect(send).not.toHaveBeenCalled();
  });
  it('grants once with exact revision and relationship, not caller identities', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(receipt, { status: 201 }));
    expect(await grantTemplateShare(trainerId, templateId, revision, client, send)).toEqual({
      kind: 'saved',
      receipt,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/template-shares',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ templateId, relationshipId, expectedRevision: revision }),
      }),
    );
  });
  it.each([
    { ...receipt, templateId: uuid(99) },
    { ...receipt, athleteId: uuid(99) },
    { ...receipt, relationshipId: uuid(99) },
    { ...receipt, trainerId: uuid(99) },
    { ...receipt, revision: 'b'.repeat(64) },
    revoked,
  ])('rejects wrong canonical grant confirmation %#', async (candidate) => {
    expect(
      await grantTemplateShare(trainerId, templateId, revision, client, async () =>
        Response.json(candidate, { status: 201 }),
      ),
    ).toEqual({ kind: 'uncertain' });
  });
  it('revokes by receipt identity and verifies preserved audit fields', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(revoked));
    expect(await revokeTemplateShare(trainerId, receipt, send)).toEqual({
      kind: 'saved',
      receipt: revoked,
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '/backend/v1/template-shares/' + id,
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(await revokeTemplateShare(trainerId, revoked, send)).toEqual({ kind: 'invalid' });
    expect(await revokeTemplateShare(uuid(99), receipt, send)).toEqual({ kind: 'invalid' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      await revokeTemplateShare(trainerId, receipt, async () => Response.json(receipt)),
    ).toEqual({ kind: 'uncertain' });
    expect(
      await revokeTemplateShare(trainerId, receipt, async () =>
        Response.json({ ...revoked, revision: 'b'.repeat(64) }),
      ),
    ).toEqual({ kind: 'uncertain' });
  });
  it.each([
    [400, 'invalid'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'uncertain'],
  ] as const)('never retries failed writes %i', async (status, kind) => {
    const send = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response(null, { status }));
    expect(await grantTemplateShare(trainerId, templateId, revision, client, send)).toEqual({
      kind,
    });
    expect(await revokeTemplateShare(trainerId, receipt, send)).toEqual({ kind });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('treats lost response as uncertain', async () => {
    const send = vi.fn<typeof fetch>().mockRejectedValue(new Error('lost'));
    expect(await grantTemplateShare(trainerId, templateId, revision, client, send)).toEqual({
      kind: 'uncertain',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
