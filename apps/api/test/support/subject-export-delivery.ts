import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';

import { z } from 'zod';

import {
  collectSyntheticSubjectExport,
  SUBJECT_EXPORT_MAX_JSON_BYTES,
  subjectExportTestDatabase,
  syntheticSubjectIdentitySchema,
} from './subject-export-candidate.js';

/**
 * In-memory, synthetic-only delivery rehearsal. No real identity, operator
 * authorization, key custodian, case registry, storage or delivery transport.
 * Do not import this from runtime code or use it to fulfill a real case.
 */
export const SYNTHETIC_EXPORT_TTL_MS = 5 * 60 * 1000;
const scope = 'limited-subject-export-v2' as const;
const format = 'ovranto-synthetic-export-envelope' as const;
const version = 1 as const;
const maxCiphertextLength = Math.ceil((SUBJECT_EXPORT_MAX_JSON_BYTES * 4) / 3);
const base64url = /^[A-Za-z0-9_-]+$/;

const approvalSchema = z.strictObject({
  caseId: z.uuid(),
  subject: syntheticSubjectIdentitySchema,
  recipient: syntheticSubjectIdentitySchema,
  custodianId: z.uuid(),
  reviewerId: z.uuid(),
  scope: z.literal(scope),
  decision: z.literal('AUTHORIZED_SYNTHETIC'),
  recipientProofDigest: z.string().regex(/^[a-f0-9]{64}$/),
});
type Approval = z.infer<typeof approvalSchema>;

const verificationSchema = z.strictObject({
  caseId: z.uuid(),
  recipient: syntheticSubjectIdentitySchema,
  proof: z.string().length(43).regex(base64url),
});

const headerSchema = z.strictObject({
  format: z.literal(format),
  version: z.literal(version),
  artifactId: z.uuid(),
  caseId: z.uuid(),
  issuedAt: z.int().nonnegative(),
  expiresAt: z.int().nonnegative(),
});
type Header = z.infer<typeof headerSchema>;
const envelopeSchema = headerSchema.extend({
  nonce: z.string().length(16).regex(base64url),
  tag: z.string().length(22).regex(base64url),
  ciphertext: z.string().min(1).max(maxCiphertextLength).regex(base64url),
});
type Envelope = z.infer<typeof envelopeSchema>;
type State = 'SEALED' | 'RELEASED' | 'REVOKED' | 'EXPIRED' | 'BLOCKED' | 'DISPOSED';
type Failure =
  'invalid-approval' | 'recipient-denied' | 'artifact-denied' | 'unavailable' | 'seal-failed';

export class SyntheticExportDeliveryError extends Error {
  constructor(readonly code: Failure) {
    super(code);
    this.name = 'SyntheticExportDeliveryError';
  }
}

function stop(code: Failure): never {
  throw new SyntheticExportDeliveryError(code);
}

function sameSubject(a: Approval['subject'], b: Approval['recipient']): boolean {
  return a.id === b.id && a.email === b.email;
}

/** Canonical, fixed-order AAD binds the envelope to the internal case decision. */
function associatedData(header: Header, approval: Approval): Buffer {
  return Buffer.from(
    JSON.stringify([
      header.format,
      header.version,
      header.artifactId,
      header.caseId,
      header.issuedAt,
      header.expiresAt,
      approval.scope,
      approval.decision,
      approval.subject.id,
      approval.subject.email,
      approval.recipient.id,
      approval.recipient.email,
      approval.custodianId,
      approval.reviewerId,
      approval.recipientProofDigest,
    ]),
    'utf8',
  );
}

function canonicalBytes(value: string, max: number, exact?: number): Buffer {
  const bytes = Buffer.from(value, 'base64url');
  if (
    bytes.length > max ||
    (exact !== undefined && bytes.length !== exact) ||
    bytes.toString('base64url') !== value
  )
    stop('artifact-denied');
  return bytes;
}

function readClock(clock: () => number): number {
  try {
    return clock();
  } catch {
    return Number.NaN;
  }
}

function validNow(now: number): boolean {
  return (
    Number.isSafeInteger(now) &&
    now >= 0 &&
    now <= Number.MAX_SAFE_INTEGER - SYNTHETIC_EXPORT_TTL_MS
  );
}

/**
 * One isolated case and one envelope per instance, with a randomly generated
 * key held separately from the serialized envelope. The proof digest is
 * supplied by an independent synthetic fixture; no real verification is
 * implemented or implied by a matching proof. Terminal transitions are
 * synchronous and local to this instance, not durable/distributed.
 */
export class SyntheticSubjectExportDelivery {
  #state: State = 'SEALED';
  #key: Buffer | null;
  readonly #approval: Approval;
  readonly #header: Header;
  readonly #sealed: Envelope;
  readonly #clock: () => number;

  private constructor(
    approval: Approval,
    header: Header,
    sealed: Envelope,
    key: Buffer,
    clock: () => number,
  ) {
    this.#key = key;
    this.#approval = approval;
    this.#header = header;
    this.#sealed = sealed;
    this.#clock = clock;
  }

  static async seal(
    input: unknown,
    clock: () => number = Date.now,
  ): Promise<SyntheticSubjectExportDelivery> {
    subjectExportTestDatabase(process.env);
    const parsed = approvalSchema.safeParse(input);
    if (!parsed.success) stop('invalid-approval');
    const approval = parsed.data;
    if (
      !sameSubject(approval.subject, approval.recipient) ||
      new Set([approval.custodianId, approval.reviewerId, approval.subject.id]).size !== 3
    )
      stop('invalid-approval');

    // Never accept arbitrary caller-provided plaintext or a mismatched subject.
    // The existing collector uses the same synthetic-only database and identity fence.
    const json = await collectSyntheticSubjectExport(approval.subject);
    const now = readClock(clock);
    if (!validNow(now)) stop('seal-failed');
    const header: Header = {
      format,
      version,
      artifactId: randomUUID(),
      caseId: approval.caseId,
      issuedAt: now,
      expiresAt: now + SYNTHETIC_EXPORT_TTL_MS,
    };
    const key = randomBytes(32);
    const plaintext = Buffer.from(json, 'utf8');
    try {
      if (plaintext.length > SUBJECT_EXPORT_MAX_JSON_BYTES) stop('seal-failed');
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
      cipher.setAAD(associatedData(header, approval));
      const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      const sealed: Envelope = {
        ...header,
        nonce: nonce.toString('base64url'),
        tag: cipher.getAuthTag().toString('base64url'),
        ciphertext: ciphertext.toString('base64url'),
      };
      return new SyntheticSubjectExportDelivery(approval, header, sealed, key, clock);
    } catch {
      key.fill(0);
      return stop('seal-failed');
    } finally {
      plaintext.fill(0);
    }
  }

  /** Copy of the ciphertext container, without the key, proof or subject email. */
  get envelope(): Envelope {
    return { ...this.#sealed };
  }

  get state(): State {
    return this.#state;
  }

  #terminate(state: Exclude<State, 'SEALED'>): void {
    if (this.#state !== 'SEALED') return;
    this.#key?.fill(0);
    this.#key = null;
    this.#state = state;
  }

  /** Fixture control, not an operator authorization mechanism. */
  revoke(): void {
    this.#terminate('REVOKED');
  }

  dispose(): void {
    this.#terminate('DISPOSED');
  }

  /** Explicit cleanup sweep; no timer, persistent retention or scheduling. */
  expireIfDue(): void {
    if (this.#state !== 'SEALED') return;
    const now = readClock(this.#clock);
    if (!validNow(now) || now < this.#header.issuedAt) this.#terminate('BLOCKED');
    else if (now >= this.#header.expiresAt) this.#terminate('EXPIRED');
  }

  release(envelopeInput: unknown, verificationInput: unknown): string {
    try {
      subjectExportTestDatabase(process.env);
    } catch {
      this.#terminate('BLOCKED');
      return stop('unavailable');
    }
    this.expireIfDue();
    if (this.#state !== 'SEALED' || !this.#key) stop('unavailable');

    const verified = verificationSchema.safeParse(verificationInput);
    if (
      !verified.success ||
      verified.data.caseId !== this.#approval.caseId ||
      !sameSubject(verified.data.recipient, this.#approval.recipient)
    )
      stop('recipient-denied');

    // A wrong proof does not consume a legitimate envelope. The high-entropy
    // proof is issued outside this class by the synthetic test fixture.
    const proof = Buffer.from(verified.data.proof, 'base64url');
    try {
      if (
        proof.length !== 32 ||
        proof.toString('base64url') !== verified.data.proof ||
        !timingSafeEqual(
          createHash('sha256').update(proof).digest(),
          Buffer.from(this.#approval.recipientProofDigest, 'hex'),
        )
      )
        stop('recipient-denied');
    } finally {
      proof.fill(0);
    }

    // Only after recipient checks, validate the container and authenticate
    // ciphertext. Any malformed/tampered container blocks this rehearsal.
    let partial: Buffer | undefined;
    let final: Buffer | undefined;
    let plaintext: Buffer | undefined;
    try {
      const parsed = envelopeSchema.safeParse(envelopeInput);
      if (!parsed.success) stop('artifact-denied');
      const envelope = parsed.data;
      if (
        envelope.artifactId !== this.#header.artifactId ||
        envelope.caseId !== this.#header.caseId ||
        envelope.issuedAt !== this.#header.issuedAt ||
        envelope.expiresAt !== this.#header.expiresAt
      )
        stop('artifact-denied');

      const nonce = canonicalBytes(envelope.nonce, 12, 12);
      const tag = canonicalBytes(envelope.tag, 16, 16);
      const ciphertext = canonicalBytes(envelope.ciphertext, SUBJECT_EXPORT_MAX_JSON_BYTES);
      const decipher = createDecipheriv('aes-256-gcm', this.#key, nonce, { authTagLength: 16 });
      decipher.setAAD(associatedData(envelope, this.#approval));
      decipher.setAuthTag(tag);
      partial = decipher.update(ciphertext);
      final = decipher.final();
      plaintext = Buffer.concat([partial, final]);
      // Check expiry again after authentication, immediately before release.
      this.expireIfDue();
      if (this.#state !== 'SEALED') stop('unavailable');
      const json = plaintext.toString('utf8');
      this.#terminate('RELEASED');
      return json;
    } catch (error) {
      if (error instanceof SyntheticExportDeliveryError && error.code === 'unavailable')
        throw error;
      this.#terminate('BLOCKED');
      return stop('artifact-denied');
    } finally {
      partial?.fill(0);
      final?.fill(0);
      plaintext?.fill(0);
    }
  }
}
