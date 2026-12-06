/**
 * Proposed shared-template boundary. All inputs must come from authoritative
 * persisted state, not request claims. This pure policy does not perform reads,
 * acquire locks, or itself enable any cross-account API.
 */
type SharingAccount = {
  id: string;
  athlete: boolean;
  trainer: boolean;
  admin: boolean;
};

type Relationship = {
  id: string;
  trainerId: string;
  athleteId: string;
  status: 'PENDING' | 'ACTIVE' | 'DECLINED' | 'CANCELLED' | 'TERMINATED';
};

type ShareSource = {
  id: string;
  ownerId: string;
  archivedAt: Date | null;
  revision: string;
};

type ShareReceipt = {
  templateId: string;
  relationshipId: string;
  trainerId: string;
  athleteId: string;
  revision: string;
  revokedAt: Date | null;
  revokedById: string | null;
};

type SharingContext = {
  trainer: SharingAccount;
  athlete: SharingAccount;
  relationship: Relationship;
  source: ShareSource;
  // Must be derived from current locked catalog rows using ordinary
  // Trainer library eligibility: GLOBAL or this trainer's TRAINER_CUSTOM.
  shareablePrescription: boolean;
};

const validRevision = (revision: string) => /^[a-f0-9]{64}$/.test(revision);

function currentSharingContext(context: SharingContext): boolean {
  const { trainer, athlete, relationship, source, shareablePrescription } = context;
  return (
    trainer.id !== athlete.id &&
    trainer.athlete &&
    trainer.trainer &&
    !trainer.admin &&
    athlete.athlete &&
    !athlete.admin &&
    relationship.status === 'ACTIVE' &&
    relationship.trainerId === trainer.id &&
    relationship.athleteId === athlete.id &&
    source.ownerId === trainer.id &&
    source.archivedAt === null &&
    validRevision(source.revision) &&
    shareablePrescription
  );
}

export function canGrantTemplateShare(
  actorId: string,
  expectedRevision: string,
  context: SharingContext,
): boolean {
  return (
    actorId === context.trainer.id &&
    expectedRevision === context.source.revision &&
    currentSharingContext(context)
  );
}

/** Both read and apply use this gate; read does not grant mutation rights. */
export function canUseTemplateShare(
  actorId: string,
  receipt: ShareReceipt,
  context: SharingContext,
): boolean {
  return (
    actorId === context.athlete.id &&
    receipt.templateId === context.source.id &&
    receipt.relationshipId === context.relationship.id &&
    receipt.trainerId === context.trainer.id &&
    receipt.athleteId === context.athlete.id &&
    receipt.revokedAt === null &&
    receipt.revokedById === null &&
    receipt.revision === context.source.revision &&
    currentSharingContext(context)
  );
}

/** Either still-eligible ordinary participant may explicitly revoke a
 * receipt even after the relationship ends or Trainer approval is lost.
 * This authorizes only revocation of metadata, never access to its content. */
export function canRevokeTemplateShare(actor: SharingAccount, receipt: ShareReceipt): boolean {
  return (
    actor.athlete &&
    !actor.admin &&
    (actor.id === receipt.trainerId || actor.id === receipt.athleteId) &&
    receipt.revokedAt === null &&
    receipt.revokedById === null
  );
}
