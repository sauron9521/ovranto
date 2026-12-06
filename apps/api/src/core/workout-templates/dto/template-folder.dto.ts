import { z } from 'zod';
export const templateFolderIdSchema = z.string().uuid();
const name = z.string().trim().min(2).max(120);
export const createTemplateFolderSchema = z.strictObject({ name });
export const updateTemplateFolderSchema = createTemplateFolderSchema;
export const templateFolderListSchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['active', 'archived', 'all']).default('active'),
});
const ids = z.array(templateFolderIdSchema).max(100);
export const reorderTemplateFoldersSchema = z.strictObject({ expectedIds: ids, folderIds: ids });
export type CreateTemplateFolderDto = z.infer<typeof createTemplateFolderSchema>;
export type TemplateFolderListDto = z.infer<typeof templateFolderListSchema>;
export type ReorderTemplateFoldersDto = z.infer<typeof reorderTemplateFoldersSchema>;
