import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TrainerApplicationsController } from '../../controllers/trainer-applications.controller.js';
import type { TrainerApplicationsService } from '#core/trainer-onboarding/public-api';

describe('TrainerApplicationsController', () => {
  const service = {
    findMine: vi.fn(),
    submit: vi.fn(),
    updateMine: vi.fn(),
  };
  const authorization = { authorize: vi.fn() };
  const controller = new TrainerApplicationsController(
    service as unknown as TrainerApplicationsService,
    authorization as never,
  );
  const actor = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
  const input = { applicantNote: 'I coach and create personalized training programs.' };

  beforeEach(() => {
    vi.resetAllMocks();
    authorization.authorize.mockResolvedValue(undefined);
  });

  it('reads only the authenticated account applications', async () => {
    service.findMine.mockResolvedValue(null);
    await expect(controller.findMine(actor)).resolves.toEqual({ application: null });
    expect(service.findMine).toHaveBeenCalledWith(actor);
  });

  it('submits only the authenticated owner and validated text', async () => {
    service.submit.mockResolvedValue({ id: 'submitted', status: 'PENDING' });
    await expect(controller.submit(actor, input)).resolves.toMatchObject({ status: 'PENDING' });
    expect(service.submit).toHaveBeenCalledWith(actor, input);
  });

  it('edits only the pending application owned by the authenticated user', async () => {
    service.updateMine.mockResolvedValue({ id: 'submitted', status: 'PENDING' });
    await controller.updateMine(actor, input);
    expect(service.updateMine).toHaveBeenCalledWith(actor, input);
  });
});
