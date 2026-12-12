import { AccountDeletionRequestsController } from '../../controllers/account-deletion-requests.controller.js';
import type { AccountDeletionRequestsService } from '#core/account-deletion-requests/public-api';

describe('AccountDeletionRequestsController', () => {
  const service = { findOwn: vi.fn(), submit: vi.fn() };
  const authorization = { authorize: vi.fn().mockResolvedValue(undefined) };
  const controller = new AccountDeletionRequestsController(
    service as unknown as AccountDeletionRequestsService,
    authorization as never,
  );

  it('scopes the status read to the authenticated user', async () => {
    const status = { request: null };
    service.findOwn.mockResolvedValue(status);
    await expect(controller.findOwn('f09d7567-626e-45d8-99f1-829ce4204fbd')).resolves.toBe(status);
    expect(service.findOwn).toHaveBeenCalledExactlyOnceWith('f09d7567-626e-45d8-99f1-829ce4204fbd');
  });

  it('forwards the authenticated user and validated confirmation to the service', async () => {
    const input = { confirm: true as const, password: 'CurrentPassword!' };
    const result = { request: { id: 'receipt-1', status: 'REQUESTED', requestedAt: new Date() } };
    service.submit.mockResolvedValue(result);
    await expect(controller.submit('f09d7567-626e-45d8-99f1-829ce4204fbd', input)).resolves.toBe(
      result,
    );
    expect(service.submit).toHaveBeenCalledExactlyOnceWith(
      'f09d7567-626e-45d8-99f1-829ce4204fbd',
      input,
    );
  });
});
