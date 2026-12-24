import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '#prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  collectSyntheticSubjectExport,
  SUBJECT_EXPORT_MAX_JSON_BYTES,
  subjectExportTestDatabase,
} from '../../support/subject-export-candidate.js';
import {
  SYNTHETIC_EXPORT_TTL_MS,
  SyntheticSubjectExportDelivery,
} from '../../support/subject-export-delivery.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

type Subject = { id: string; email: string };
type Envelope = SyntheticSubjectExportDelivery['envelope'];

function caseFixture(subject: Subject) {
  // Stand-in for a separate verified channel. No real credentials or actor
  // authorization are involved; the test issues independent random proofs.
  const bytes = randomBytes(32);
  const proof = bytes.toString('base64url');
  const recipientProofDigest = createHash('sha256').update(bytes).digest('hex');
  bytes.fill(0);
  const caseId = randomUUID();
  return {
    approval: {
      caseId,
      subject,
      recipient: subject,
      custodianId: randomUUID(),
      reviewerId: randomUUID(),
      scope: 'limited-subject-export-v2',
      decision: 'AUTHORIZED_SYNTHETIC',
      recipientProofDigest,
    },
    verification: { caseId, recipient: subject, proof },
  };
}

function tamper(value: string): string {
  return (value.startsWith('A') ? 'B' : 'A') + value.slice(1);
}

describe('Synthetic subject export protected delivery rehearsal (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let first: Subject;
  let second: Subject;
  const userIds: string[] = [];
  const suffix = randomUUID();
  const instant = Date.parse('2026-01-01T10:00:00.000Z');

  async function subject(label: string): Promise<Subject> {
    const created = await prisma.user.create({
      data: {
        email: `privacy-export-fixture-delivery-${label}-${suffix}@example.test`,
        passwordHash: `synthetic-secret-${label}-${suffix}`,
        role: 'ATHLETE',
        profile: { create: { displayName: `synthetic-profile-${label}-${suffix}` } },
      },
      select: { id: true, email: true },
    });
    userIds.push(created.id);
    return created;
  }

  beforeAll(async () => {
    useTestDatabase();
    const { connectionString } = subjectExportTestDatabase(process.env);
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    first = await subject('first');
    second = await subject('second');
  }, 25_000);

  afterAll(async () => {
    if (!prisma) return;
    try {
      await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('seals the real synthetic collector output, keeps secrets separate and releases each case once', async () => {
    const a = caseFixture(first);
    const b = caseFixture(second);
    const firstExport = await SyntheticSubjectExportDelivery.seal(a.approval);
    const secondExport = await SyntheticSubjectExportDelivery.seal(b.approval);
    let repeated: SyntheticSubjectExportDelivery | undefined;
    try {
      repeated = await SyntheticSubjectExportDelivery.seal(a.approval);
      expect(firstExport.envelope.nonce).not.toBe(repeated.envelope.nonce);
      expect(firstExport.envelope.ciphertext).not.toBe(repeated.envelope.ciphertext);
      expect(firstExport.envelope.tag).not.toBe(repeated.envelope.tag);
      expect(firstExport.envelope.artifactId).not.toBe(repeated.envelope.artifactId);
      // Serializing the rehearsal object itself must not leak its internal data.
      expect(JSON.stringify(firstExport)).toBe('{}');

      for (const [delivery, fixture, own, foreign] of [
        [firstExport, a, first, second],
        [secondExport, b, second, first],
      ] as const) {
        const envelope = delivery.envelope;
        expect(envelope.expiresAt - envelope.issuedAt).toBe(SYNTHETIC_EXPORT_TTL_MS);
        const encoded = JSON.stringify(envelope);
        for (const secret of [
          own.email,
          own.id,
          foreign.email,
          fixture.approval.recipientProofDigest,
          fixture.verification.proof,
          'synthetic-profile-',
          'synthetic-secret-',
        ]) {
          expect(encoded).not.toContain(secret);
        }
        expect(Object.keys(envelope).sort()).toEqual(
          [
            'format',
            'version',
            'artifactId',
            'caseId',
            'issuedAt',
            'expiresAt',
            'nonce',
            'tag',
            'ciphertext',
          ].sort(),
        );
        const json = delivery.release(envelope, fixture.verification);
        const original = await collectSyntheticSubjectExport(own);
        // New snapshot timestamps differ, but all selected persisted records must match.
        const snapshot = JSON.parse(original) as Record<string, unknown>;
        expect(JSON.parse(json)).toEqual({ ...snapshot, snapshotAt: expect.any(String) });
        expect(JSON.parse(json)).toMatchObject({
          format: 'ovranto-synthetic-subject-export-candidate',
          version: 2,
          complete: false,
          account: { id: own.id, email: own.email },
        });
        expect(json).not.toContain(foreign.email);
        expect(json).not.toContain('synthetic-secret-');
        expect(delivery.state).toBe('RELEASED');
        expect(() => delivery.release(envelope, fixture.verification)).toThrow('unavailable');
      }
    } finally {
      firstExport.dispose();
      secondExport.dispose();
      repeated?.dispose();
    }
  });

  it('denies wrong case, subject, email, proof and missing proof without consuming the correct artifact', async () => {
    const fixture = caseFixture(first);
    const delivery = await SyntheticSubjectExportDelivery.seal(fixture.approval);
    try {
      const envelope = delivery.envelope;
      for (const presented of [
        { ...fixture.verification, caseId: randomUUID() },
        { ...fixture.verification, recipient: second },
        { ...fixture.verification, recipient: { id: first.id, email: second.email } },
        { ...fixture.verification, proof: randomBytes(32).toString('base64url') },
        { caseId: fixture.approval.caseId, recipient: first },
      ]) {
        expect(() => delivery.release(envelope, presented)).toThrow('recipient-denied');
        expect(delivery.state).toBe('SEALED');
      }
      expect(JSON.parse(delivery.release(envelope, fixture.verification))).toMatchObject({
        account: { id: first.id },
      });
      expect(delivery.state).toBe('RELEASED');
    } finally {
      delivery.dispose();
    }
  });

  it('does not accept an envelope swapped from another case or consume the other case', async () => {
    const a = caseFixture(first);
    const b = caseFixture(second);
    const firstExport = await SyntheticSubjectExportDelivery.seal(a.approval);
    const secondExport = await SyntheticSubjectExportDelivery.seal(b.approval);
    try {
      // A valid fixture proof for A does not authorize B's envelope.
      expect(() => firstExport.release(secondExport.envelope, a.verification)).toThrow(
        'artifact-denied',
      );
      expect(firstExport.state).toBe('BLOCKED');
      expect(() => firstExport.release(firstExport.envelope, a.verification)).toThrow(
        'unavailable',
      );
      // B still releases independently.
      expect(JSON.parse(secondExport.release(secondExport.envelope, b.verification))).toMatchObject(
        {
          account: { id: second.id },
        },
      );
    } finally {
      firstExport.dispose();
      secondExport.dispose();
    }
  });

  it.each([
    ['ciphertext', (e: Envelope) => ({ ...e, ciphertext: tamper(e.ciphertext) })],
    ['nonce', (e: Envelope) => ({ ...e, nonce: tamper(e.nonce) })],
    ['tag', (e: Envelope) => ({ ...e, tag: tamper(e.tag) })],
    ['case id', (e: Envelope) => ({ ...e, caseId: randomUUID() })],
    ['expiry', (e: Envelope) => ({ ...e, expiresAt: e.expiresAt + 1 })],
    ['version', (e: Envelope) => ({ ...e, version: 0 })],
    [
      'oversized ciphertext',
      (e: Envelope) => ({
        ...e,
        ciphertext: 'A'.repeat(Math.ceil((SUBJECT_EXPORT_MAX_JSON_BYTES * 4) / 3) + 1),
      }),
    ],
    ['unexpected key field', (e: Envelope) => ({ ...e, key: 'not-an-export-key' })],
  ] as const)(
    'blocks tampered or malformed %s before any plaintext is returned',
    async (_label, mutate) => {
      const fixture = caseFixture(first);
      const delivery = await SyntheticSubjectExportDelivery.seal(fixture.approval);
      try {
        const envelope = delivery.envelope;
        expect(() => delivery.release(mutate(envelope), fixture.verification)).toThrow(
          'artifact-denied',
        );
        expect(delivery.state).toBe('BLOCKED');
        expect(() => delivery.release(envelope, fixture.verification)).toThrow('unavailable');
      } finally {
        delivery.dispose();
      }
    },
  );

  it('allows release just before expiry, denies at the exact boundary, and can sweep expired keys', async () => {
    let now = instant;
    const clock = () => now;
    const a = caseFixture(first);
    const b = caseFixture(second);
    const c = caseFixture(first);
    const firstExport = await SyntheticSubjectExportDelivery.seal(a.approval, clock);
    const expired = await SyntheticSubjectExportDelivery.seal(b.approval, clock);
    const swept = await SyntheticSubjectExportDelivery.seal(c.approval, clock);
    try {
      now = instant + SYNTHETIC_EXPORT_TTL_MS - 1;
      expect(JSON.parse(firstExport.release(firstExport.envelope, a.verification))).toMatchObject({
        account: { id: first.id },
      });
      now += 1;
      expect(() => expired.release(expired.envelope, b.verification)).toThrow('unavailable');
      expect(expired.state).toBe('EXPIRED');
      swept.expireIfDue();
      expect(swept.state).toBe('EXPIRED');
      expect(() => swept.release(swept.envelope, c.verification)).toThrow('unavailable');
      // A backward clock cannot restore availability.
      now = instant;
      expect(() => expired.release(expired.envelope, b.verification)).toThrow('unavailable');
    } finally {
      firstExport.dispose();
      expired.dispose();
      swept.dispose();
    }
  });

  it('does not return plaintext if expiry is reached during the release operation', async () => {
    const fixture = caseFixture(first);
    const times = [
      instant,
      instant + SYNTHETIC_EXPORT_TTL_MS - 1,
      instant + SYNTHETIC_EXPORT_TTL_MS,
    ];
    const delivery = await SyntheticSubjectExportDelivery.seal(
      fixture.approval,
      () => times.shift() ?? Number.NaN,
    );
    try {
      expect(() => delivery.release(delivery.envelope, fixture.verification)).toThrow(
        'unavailable',
      );
      expect(delivery.state).toBe('EXPIRED');
      expect(() => delivery.release(delivery.envelope, fixture.verification)).toThrow(
        'unavailable',
      );
    } finally {
      delivery.dispose();
    }
  });

  it('denies release after explicit revocation or disposal', async () => {
    const a = caseFixture(first);
    const b = caseFixture(second);
    const revoked = await SyntheticSubjectExportDelivery.seal(a.approval);
    const disposed = await SyntheticSubjectExportDelivery.seal(b.approval);
    try {
      revoked.revoke();
      revoked.revoke();
      disposed.dispose();
      expect(revoked.state).toBe('REVOKED');
      expect(disposed.state).toBe('DISPOSED');
      expect(() => revoked.release(revoked.envelope, a.verification)).toThrow('unavailable');
      expect(() => disposed.release(disposed.envelope, b.verification)).toThrow('unavailable');
    } finally {
      revoked.dispose();
      disposed.dispose();
    }
  });

  it('requires a scoped synthetic approval with a distinct reviewer and custodian', async () => {
    const { approval } = caseFixture(first);
    for (const invalid of [
      { ...approval, reviewerId: approval.custodianId },
      { ...approval, reviewerId: first.id },
      { ...approval, custodianId: first.id },
      { ...approval, recipient: second },
      { ...approval, scope: 'full-account-export' },
      { ...approval, decision: 'PENDING' },
      { ...approval, recipientProofDigest: 'invalid' },
    ])
      await expect(SyntheticSubjectExportDelivery.seal(invalid)).rejects.toThrow(
        'invalid-approval',
      );

    const identity = { id: first.id, email: second.email };
    await expect(
      SyntheticSubjectExportDelivery.seal({ ...approval, subject: identity, recipient: identity }),
    ).rejects.toThrow('subject-not-eligible');
  });

  it('fails closed on a broken or regressing rehearsal clock', async () => {
    const fixture = caseFixture(first);
    await expect(
      SyntheticSubjectExportDelivery.seal(fixture.approval, () => Number.NaN),
    ).rejects.toThrow('seal-failed');
    let now = instant;
    const delivery = await SyntheticSubjectExportDelivery.seal(fixture.approval, () => now);
    try {
      now -= 1;
      expect(() => delivery.release(delivery.envelope, fixture.verification)).toThrow(
        'unavailable',
      );
      expect(delivery.state).toBe('BLOCKED');
    } finally {
      delivery.dispose();
    }
  });

  it('checks the existing test-only environment fence both on seal and release', async () => {
    const fixture = caseFixture(first);
    const delivery = await SyntheticSubjectExportDelivery.seal(fixture.approval);
    try {
      vi.stubEnv('NODE_ENV', 'production');
      await expect(SyntheticSubjectExportDelivery.seal(fixture.approval)).rejects.toThrow(
        'unsafe-environment',
      );
      expect(() => delivery.release(delivery.envelope, fixture.verification)).toThrow(
        'unavailable',
      );
      expect(delivery.state).toBe('BLOCKED');
    } finally {
      vi.unstubAllEnvs();
      delivery.dispose();
    }
  });
});
