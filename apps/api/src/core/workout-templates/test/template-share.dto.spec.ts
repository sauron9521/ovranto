import { grantTemplateShareSchema, templateShareListSchema } from '../dto/template-share.dto.js';
describe('template share input', () => {
  const id = '123e4567-e89b-42d3-a456-000000000001';
  const input = { templateId: id, relationshipId: id, expectedRevision: 'a'.repeat(64) };
  it('requires a reviewed revision and prohibits client-supplied participants', () => {
    expect(grantTemplateShareSchema.parse(input)).toEqual(input);
    for (const value of [
      { ...input, athleteId: id },
      { ...input, trainerId: id },
      { ...input, expectedRevision: 'bad' },
      { ...input, relationshipId: 'bad' },
    ])
      expect(grantTemplateShareSchema.safeParse(value).success).toBe(false);
  });
  it('requires a bounded participant direction', () => {
    expect(templateShareListSchema.parse({ direction: 'received' })).toEqual({
      direction: 'received',
      page: 1,
      limit: 20,
    });
    for (const value of [
      {},
      { direction: 'all' },
      { direction: 'issued', limit: 101 },
      { direction: 'issued', ownerId: id },
    ])
      expect(templateShareListSchema.safeParse(value).success).toBe(false);
  });
});
