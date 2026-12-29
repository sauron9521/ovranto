import { describe, expect, it } from 'vitest';
import {
  parseReceivedTemplate,
  parseReceivedShares,
  receivedPage,
} from '@ovranto/api-client/received-template';

const uuid = (n) => '123e4567-e89b-42d3-a456-' + String(n).padStart(12, '0');
const actor = uuid(1),
  share = uuid(2),
  trainer = uuid(3),
  rev = 'a'.repeat(64);
const timestamp = '2026-12-06T10:00:00.000Z';
const receipt = {
  id: share,
  templateId: uuid(6),
  relationshipId: uuid(7),
  trainerId: trainer,
  athleteId: actor,
  revision: rev,
  grantedAt: timestamp,
  revokedAt: null,
  revokedById: null,
};
const set = {
  id: uuid(8),
  setNumber: 1,
  setType: 'WORKING',
  plannedReps: 8,
  plannedWeightKg: '62.5',
  plannedDurationSeconds: null,
  plannedDistanceMeters: null,
  restSeconds: 0,
  targetRpe: '8.5',
  targetRir: 0,
  notes: 'Pause',
};
const ex = {
  id: uuid(9),
  exerciseId: uuid(10),
  exerciseNameSnapshot: 'Bench',
  exerciseTypeSnapshot: 'STRENGTH',
  sortOrder: 0,
  notes: null,
  sets: [set],
};
const content = { shareId: share, revision: rev, title: 'Strength', notes: null, exercises: [ex] };
const page = (data) => ({
  data,
  meta: { total: data.length, skip: 0, take: 20, totalPages: data.length ? 1 : 0 },
});

describe('Received template projection', () => {
  it('preserves exact decimal strings and zeros while projecting only allowed fields', () => {
    expect(parseReceivedTemplate({ ...content, ownerId: trainer }, share)).toEqual(content);
  });
  it.each([
    { ...content, shareId: uuid(99) },
    { ...content, revision: 'bad' },
    { ...content, exercises: [] },
    { ...content, exercises: [{ ...ex, sortOrder: 1 }] },
    { ...content, exercises: [{ ...ex, sets: [] }] },
    { ...content, exercises: [{ ...ex, sets: [{ ...set, plannedWeightKg: 62.5 }] }] },
    { ...content, exercises: [{ ...ex, sets: [{ ...set, targetRpe: '8.55' }] }] },
    { ...content, exercises: [{ ...ex, sets: [{ ...set, id: ex.id }] }] },
  ])('rejects invalid or mismatched content %#', (candidate) =>
    expect(parseReceivedTemplate(candidate, share)).toBeNull(),
  );
  it.each([
    ['case-variant self share', [{ ...receipt, trainerId: actor.toUpperCase() }]],
    [
      'conflicting owner of same template',
      [receipt, { ...receipt, id: uuid(90), trainerId: uuid(91), relationshipId: uuid(92) }],
    ],
    [
      'conflicting participants of same relationship',
      [receipt, { ...receipt, id: uuid(90), trainerId: uuid(91), templateId: uuid(92) }],
    ],
    [
      'duplicate open template and relationship',
      [receipt, { ...receipt, id: uuid(90), revision: 'b'.repeat(64) }],
    ],
    [
      'case-variant duplicate open pair',
      [
        receipt,
        {
          ...receipt,
          id: uuid(90),
          templateId: receipt.templateId.toUpperCase(),
          relationshipId: receipt.relationshipId.toUpperCase(),
        },
      ],
    ],
  ])('rejects inconsistent whole receipt page: %s', (_name, rows) => {
    expect(parseReceivedShares(page(rows), actor, 1)).toBeNull();
  });
  it('preserves regrants and different templates or historical relationships', () => {
    const rows = [
      receipt,
      {
        ...receipt,
        id: uuid(90),
        revision: 'b'.repeat(64),
        revokedAt: timestamp,
        revokedById: trainer,
      },
      { ...receipt, id: uuid(91), templateId: uuid(92) },
      { ...receipt, id: uuid(93), relationshipId: uuid(94) },
    ];
    expect(parseReceivedShares(page(rows), actor, 1)).toEqual({
      data: rows,
      total: 4,
      totalPages: 1,
    });
  });
  it('validates recipient scope, revocation metadata and pagination', () => {
    expect(parseReceivedShares(page([receipt]), actor, 1)).toEqual({
      data: [receipt],
      total: 1,
      totalPages: 1,
    });
    expect(parseReceivedShares(page([{ ...receipt, athleteId: uuid(99) }]), actor, 1)).toBeNull();
    expect(parseReceivedShares(page([receipt, receipt]), actor, 1)).toBeNull();
    expect(parseReceivedShares(page([{ ...receipt, revokedById: trainer }]), actor, 1)).toBeNull();
    expect(parseReceivedShares(page([receipt]), actor, 2)).toBeNull();
    expect(receivedPage(['2'])).toBe(1);
    expect(receivedPage('10001')).toBe(1);
    expect(receivedPage('2')).toBe(2);
  });
});
