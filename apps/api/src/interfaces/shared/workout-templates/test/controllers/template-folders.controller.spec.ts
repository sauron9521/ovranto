import { TemplateFoldersController } from '../../controllers/template-folders.controller.js';
import type { TemplateFoldersService } from '#core/workout-templates/public-api';
describe('TemplateFoldersController', () => {
  it('forwards only the authenticated owner and validated DTOs', async () => {
    const service = {
      list: vi.fn(),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      archive: vi.fn(),
      reorder: vi.fn(),
    };
    const controller = new TemplateFoldersController(service as unknown as TemplateFoldersService);
    const actor = { id: 'authenticated-owner' };
    const body = { name: 'Strength' };
    const query = { page: 1, limit: 20, status: 'active' as const };
    const reorder = { expectedIds: ['folder'], folderIds: ['folder'] };
    await controller.list(actor, query);
    await controller.findOne(actor, 'folder');
    await controller.create(actor, body);
    await controller.update(actor, 'folder', body);
    await controller.archive(actor, 'folder');
    await controller.reorder(actor, reorder);
    expect(service.list).toHaveBeenCalledExactlyOnceWith(actor.id, query);
    expect(service.findOne).toHaveBeenCalledExactlyOnceWith(actor.id, 'folder');
    expect(service.create).toHaveBeenCalledExactlyOnceWith(actor.id, body);
    expect(service.update).toHaveBeenCalledExactlyOnceWith(actor.id, 'folder', body);
    expect(service.archive).toHaveBeenCalledExactlyOnceWith(actor.id, 'folder');
    expect(service.reorder).toHaveBeenCalledExactlyOnceWith(actor.id, reorder);
  });
});
