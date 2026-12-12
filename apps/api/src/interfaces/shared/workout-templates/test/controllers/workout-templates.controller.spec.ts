import { WorkoutTemplatesController } from '../../controllers/workout-templates.controller.js';
import type { WorkoutTemplatesService } from '#core/workout-templates/public-api';

describe('WorkoutTemplatesController', () => {
  it('forwards the authenticated owner and validated inputs', async () => {
    const service = {
      list: vi.fn(),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      move: vi.fn(),
      clone: vi.fn(),
      archive: vi.fn(),
      reorder: vi.fn(),
    };
    const authorization = { authorize: vi.fn().mockResolvedValue(undefined) };
    const controller = new WorkoutTemplatesController(
      service as unknown as WorkoutTemplatesService,
      authorization as never,
    );
    const actor = { id: 'owner' },
      id = 'template',
      expectedRevision = 'a'.repeat(64);
    const content = { title: 'Strength', exercises: [] };
    const create = { ...content, folderId: null },
      update = { ...content, expectedRevision },
      move = { folderId: null, expectedRevision },
      clone = { ...move, title: 'Copy' },
      archive = { expectedRevision },
      reorder = { folderId: null, expectedIds: [id], templateIds: [id] },
      query = { page: 1, limit: 20, status: 'active' as const };
    await controller.list({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, query);
    await controller.findOne({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, id);
    await controller.create({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, create);
    await controller.update({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, id, update);
    await controller.move({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, id, move);
    await controller.clone({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, id, clone);
    await controller.archive({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, id, archive);
    await controller.reorder({ ...actor, role: 'ATHLETE', realm: 'ordinary' }, reorder);
    expect(service.list).toHaveBeenCalledExactlyOnceWith(actor.id, query);
    expect(service.findOne).toHaveBeenCalledExactlyOnceWith(actor.id, id);
    expect(service.create).toHaveBeenCalledExactlyOnceWith(actor.id, create);
    expect(service.update).toHaveBeenCalledExactlyOnceWith(actor.id, id, update);
    expect(service.move).toHaveBeenCalledExactlyOnceWith(actor.id, id, move);
    expect(service.clone).toHaveBeenCalledExactlyOnceWith(actor.id, id, clone);
    expect(service.archive).toHaveBeenCalledExactlyOnceWith(actor.id, id, archive);
    expect(service.reorder).toHaveBeenCalledExactlyOnceWith(actor.id, reorder);
  });
});
