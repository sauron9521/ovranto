import { randomUUID } from 'node:crypto';
import type { Prisma } from '#prisma/client';
import type { PrismaService } from '#infra/database/index';
import { PersistedAdminBrowserStepUpService } from '../services/persisted-admin-browser-step-up.service.js';
import type { PersistedAdminCookieAuthService } from '../services/persisted-admin-cookie-auth.service.js';
import type { PersistedAdminStepUpService } from '../services/persisted-admin-step-up.service.js';

describe('Internal browser cross-account step-up admission', () => {
  const actor = { userId: randomUUID(), sessionId: 'verified-session' };
  const targetId = randomUUID();
  const request = { method: 'POST', headers: {} };
  const required = ['admin.accounts.manage'] as const;
  const proof = { password: 'synthetic password', code: '123456' };
  const tx = {} as Prisma.TransactionClient;
  const transaction = vi.fn();
  const resolvePostPrincipal = vi.fn();
  const executeForTarget = vi.fn();
  const execute = vi.fn();
  const command = vi.fn();
  const service = new PersistedAdminBrowserStepUpService(
    { $transaction: transaction } as Pick<PrismaService, '$transaction'>,
    { resolvePostPrincipal } as Pick<PersistedAdminCookieAuthService, 'resolvePostPrincipal'>,
    { execute, executeForTarget } as unknown as PersistedAdminStepUpService,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    transaction.mockImplementation(async (callback) => callback(tx));
    resolvePostPrincipal.mockResolvedValue(actor);
    executeForTarget.mockResolvedValue('done');
  });

  it('rejects malformed target, proof or empty authority before opening a transaction', async () => {
    for (const target of [null, '', 'not-a-uuid', { targetId }]) {
      expect(await service.executeForTarget(request, required, target, proof, command)).toBeNull();
    }
    expect(
      await service.executeForTarget(
        request,
        required,
        targetId,
        { ...proof, actorId: actor.userId },
        command,
      ),
    ).toBeNull();
    expect(await service.executeForTarget(request, [], targetId, proof, command)).toBeNull();
    expect(transaction).not.toHaveBeenCalled();
    expect(executeForTarget).not.toHaveBeenCalled();
  });

  it('does not start cross-account proof for missing authority or a self target', async () => {
    resolvePostPrincipal.mockResolvedValueOnce(null);
    expect(await service.executeForTarget(request, required, targetId, proof, command)).toBeNull();
    expect(
      await service.executeForTarget(request, required, actor.userId.toUpperCase(), proof, command),
    ).toBeNull();
    expect(executeForTarget).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('forwards the trusted principal, canonical target and proof only after admission', async () => {
    expect(
      await service.executeForTarget(request, required, targetId.toUpperCase(), proof, command),
    ).toBe('done');
    expect(resolvePostPrincipal).toHaveBeenCalledExactlyOnceWith(tx, request, required);
    expect(executeForTarget).toHaveBeenCalledExactlyOnceWith(
      actor,
      required,
      targetId,
      proof,
      command,
    );
    expect(execute).not.toHaveBeenCalled();
  });
});
