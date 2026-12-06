import {
  canGrantTemplateShare,
  canUseTemplateShare,
  canRevokeTemplateShare,
} from '../domain/template-sharing.policy.js';

describe('template sharing policy', () => {
  const revision = 'a'.repeat(64);
  const trainer = { id: 'trainer', athlete: true, trainer: true, admin: false };
  const athlete = { id: 'athlete', athlete: true, trainer: false, admin: false };
  const relationship = {
    id: 'relationship',
    trainerId: trainer.id,
    athleteId: athlete.id,
    status: 'ACTIVE' as const,
  };
  const source = { id: 'template', ownerId: trainer.id, revision, archivedAt: null };
  const context = { trainer, athlete, relationship, source, shareablePrescription: true };
  const receipt = {
    templateId: source.id,
    relationshipId: relationship.id,
    trainerId: trainer.id,
    athleteId: athlete.id,
    revision,
    revokedAt: null,
    revokedById: null,
  };
  it('grants only the current Trainer owner at the reviewed revision', () => {
    expect(canGrantTemplateShare(trainer.id, revision, context)).toBe(true);
    for (const actor of [athlete.id, 'stranger'])
      expect(canGrantTemplateShare(actor, revision, context)).toBe(false);
    expect(canGrantTemplateShare(trainer.id, 'b'.repeat(64), context)).toBe(false);
    expect(
      canGrantTemplateShare(trainer.id, 'bad', {
        ...context,
        source: { ...source, revision: 'bad' },
      }),
    ).toBe(false);
  });
  it('permits only the exact recipient, template, relationship and revision', () => {
    expect(canUseTemplateShare(athlete.id, receipt, context)).toBe(true);
    for (const actor of [trainer.id, 'stranger'])
      expect(canUseTemplateShare(actor, receipt, context)).toBe(false);
    for (const changes of [
      { templateId: 'other' },
      { relationshipId: 'new-relationship' },
      { trainerId: 'other' },
      { athleteId: 'other' },
      { revision: 'b'.repeat(64) },
    ])
      expect(canUseTemplateShare(athlete.id, { ...receipt, ...changes }, context)).toBe(false);
    expect(
      canUseTemplateShare(athlete.id, receipt, {
        ...context,
        relationship: { ...relationship, id: 'new-relationship' },
      }),
    ).toBe(false);
  });
  it.each(['PENDING', 'DECLINED', 'CANCELLED', 'TERMINATED'] as const)(
    'denies grant/read/apply in %s relationship state',
    (status) => {
      const changed = { ...context, relationship: { ...relationship, status } };
      expect(canGrantTemplateShare(trainer.id, revision, changed)).toBe(false);
      expect(canUseTemplateShare(athlete.id, receipt, changed)).toBe(false);
    },
  );
  it('fails closed for inactive/ordinary capability denial, wrong ownership, source changes or unavailable prescription', () => {
    const contexts = [
      { ...context, trainer: { ...trainer, trainer: false } },
      { ...context, trainer: { ...trainer, athlete: false } },
      { ...context, trainer: { ...trainer, admin: true } },
      { ...context, athlete: { ...athlete, athlete: false } },
      { ...context, athlete: { ...athlete, admin: true } },
      { ...context, relationship: { ...relationship, trainerId: 'other' } },
      { ...context, relationship: { ...relationship, athleteId: 'other' } },
      { ...context, source: { ...source, ownerId: 'other' } },
      { ...context, source: { ...source, archivedAt: new Date() } },
      { ...context, source: { ...source, revision: 'b'.repeat(64) } },
      { ...context, shareablePrescription: false },
    ];
    for (const changed of contexts) {
      expect(canGrantTemplateShare(trainer.id, revision, changed)).toBe(false);
      expect(canUseTemplateShare(athlete.id, receipt, changed)).toBe(false);
    }
  });
  it('rejects revoked or internally inconsistent receipts and allows either ordinary party to revoke metadata', () => {
    expect(canRevokeTemplateShare(trainer, receipt)).toBe(true);
    expect(canRevokeTemplateShare({ ...trainer, trainer: false }, receipt)).toBe(true);
    expect(canRevokeTemplateShare(athlete, receipt)).toBe(true);
    for (const actor of [
      { ...athlete, id: 'stranger' },
      { ...athlete, admin: true },
      { ...athlete, athlete: false },
    ])
      expect(canRevokeTemplateShare(actor, receipt)).toBe(false);
    for (const changed of [
      { revokedAt: new Date(), revokedById: athlete.id },
      { revokedAt: new Date() },
      { revokedById: trainer.id },
    ]) {
      expect(canUseTemplateShare(athlete.id, { ...receipt, ...changed }, context)).toBe(false);
      expect(canRevokeTemplateShare(athlete, { ...receipt, ...changed })).toBe(false);
    }
  });
});
