import {
  createTemplateFolderSchema,
  templateFolderListSchema,
  reorderTemplateFoldersSchema,
} from '../dto/template-folder.dto.js';
describe('template folder DTOs', () => {
  it('trims names and rejects injected ownership, invalid names and unknown fields', () => {
    expect(createTemplateFolderSchema.parse({ name: '  Strength  ' })).toEqual({
      name: 'Strength',
    });
    for (const input of [
      { name: ' ' },
      { name: 'a' },
      { name: 'x'.repeat(121) },
      { name: 'Valid', ownerId: 'other' },
      { name: 'Valid', sortOrder: 3 },
    ])
      expect(createTemplateFolderSchema.safeParse(input).success).toBe(false);
  });
  it('provides bounded pagination and rejects unsupported status', () => {
    expect(templateFolderListSchema.parse({})).toEqual({ page: 1, limit: 20, status: 'active' });
    expect(templateFolderListSchema.parse({ page: '2', limit: '10', status: 'all' })).toEqual({
      page: 2,
      limit: 10,
      status: 'all',
    });
    for (const input of [
      { page: 0 },
      { page: 10001 },
      { limit: 101 },
      { status: 'unknown' },
      { ownerId: 'other' },
    ])
      expect(templateFolderListSchema.safeParse(input).success).toBe(false);
  });
  it('requires an expected order and bounds UUID lists', () => {
    const id = '123e4567-e89b-42d3-a456-000000000001';
    expect(
      reorderTemplateFoldersSchema.safeParse({ expectedIds: [id], folderIds: [id] }).success,
    ).toBe(true);
    for (const input of [
      { folderIds: [] },
      { expectedIds: [], folderIds: ['bad'] },
      { expectedIds: Array(101).fill(id), folderIds: [] },
    ])
      expect(reorderTemplateFoldersSchema.safeParse(input).success).toBe(false);
  });
});
