import { TemplateSharesController } from '../../controllers/template-shares.controller.js';
import type { TemplateSharesService } from '#core/workout-templates/public-api';
describe('TemplateSharesController', () => {
  it('forwards authenticated identity and explicit intent', async () => {
    const service = { grant: vi.fn(), list: vi.fn(), revoke: vi.fn(), content: vi.fn() };
    const authorization = { authorize: vi.fn().mockResolvedValue(undefined) };
    const controller = new TemplateSharesController(
      service as unknown as TemplateSharesService,
      authorization as never,
    );
    const actor = { id: 'f09d7567-626e-45d8-99f1-829ce4204fbd' },
      input = {
        templateId: 'template',
        relationshipId: 'relationship',
        expectedRevision: 'a'.repeat(64),
      },
      query = { direction: 'received' as const, page: 1, limit: 20 };
    await controller.grant(actor.id, input);
    await controller.list({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, query);
    await controller.revoke({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, 'receipt');
    await controller.content(actor.id, 'receipt');
    expect(service.content).toHaveBeenCalledExactlyOnceWith(actor.id, 'receipt');
    expect(service.grant).toHaveBeenCalledExactlyOnceWith(actor.id, input);
    expect(service.list).toHaveBeenCalledExactlyOnceWith(actor.id, query);
    expect(service.revoke).toHaveBeenCalledExactlyOnceWith(actor.id, 'receipt');
  });
});
