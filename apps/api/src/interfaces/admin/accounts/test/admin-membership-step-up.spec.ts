import { randomUUID } from 'node:crypto';
import type { Prisma } from '#prisma/client';
import type { AdminMembershipMutationService } from '#core/accounts/public-api';
import { PersistedAdminMembershipStepUpService } from '../admin-membership-step-up.service.js';
import type { PersistedAdminBrowserStepUpService } from '#core/authentication/public-api';

describe('Internal Admin membership step-up composition', () => {
  const actor = { userId: randomUUID(), sessionId: 'trusted-admin-session' };
  const targetId = randomUUID();
  const request = { method: 'POST', headers: {} };
  const proof = { password: 'synthetic password', code: '123456' };
  const payload = () => ({
    command: {
      intent: {
        targetId: targetId.toUpperCase(),
        action: 'GRANT',
        newRole: 'ADMIN',
        expected: null,
      },
      reasonCode: 'POLICY',
    },
    proof: { ...proof },
  });
  const tx = {} as Prisma.TransactionClient;
  const result = { role: 'ADMIN', status: 'ACTIVE', auditId: randomUUID() };
  const executeForTarget = vi.fn();
  const mutateWithinTransaction = vi.fn();
  const service = new PersistedAdminMembershipStepUpService(
    { executeForTarget } as Pick<PersistedAdminBrowserStepUpService, 'executeForTarget'>,
    { mutateWithinTransaction } as Pick<AdminMembershipMutationService, 'mutateWithinTransaction'>,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    mutateWithinTransaction.mockResolvedValue(result);
    executeForTarget.mockImplementation(async (_req, _permissions, target, _proof, command) =>
      command(tx, actor, target),
    );
  });

  it('validates every field before admission, without caller authority or secrets in the command', async () => {
    for (const input of [
      null,
      { ...payload(), actorId: actor.userId },
      { ...payload(), required: ['admin.console.read'] },
      { ...payload(), configuredOperatorIds: actor.userId },
      { ...payload(), targetId: randomUUID() },
      { ...payload(), proof: { ...proof, sessionId: actor.sessionId } },
      { ...payload(), proof: { ...proof, code: 'bad' } },
      { ...payload(), command: { ...payload().command, reasonCode: 'free text' } },
      { ...payload(), command: { ...payload().command, proof } },
      {
        ...payload(),
        command: {
          ...payload().command,
          intent: { ...payload().command.intent, expected: undefined },
        },
      },
    ]) {
      await expect(service.execute(request, input)).resolves.toBeNull();
    }
    expect(executeForTarget).not.toHaveBeenCalled();
    expect(mutateWithinTransaction).not.toHaveBeenCalled();
  });

  it('uses only fixed role permission, canonical target and the exact trusted transaction/actor', async () => {
    await expect(service.execute(request, payload())).resolves.toEqual(result);
    expect(executeForTarget).toHaveBeenCalledExactlyOnceWith(
      request,
      ['admin.roles.assign'],
      targetId,
      proof,
      expect.any(Function),
    );
    expect(mutateWithinTransaction).toHaveBeenCalledExactlyOnceWith(tx, actor.userId, targetId, {
      ...payload().command,
      intent: { ...payload().command.intent, targetId },
    });
  });

  it('snapshots the complete command before async admission and rejects callback target mismatch', async () => {
    const input = payload();
    executeForTarget.mockImplementationOnce(async (_req, _required, target, _proof, command) => {
      input.command.intent.targetId = randomUUID();
      input.command.intent.newRole = 'SUPER_ADMIN';
      input.command.reasonCode = 'ERROR_CORRECTION';
      return command(tx, actor, target);
    });
    await expect(service.execute(request, input)).resolves.toEqual(result);
    expect(mutateWithinTransaction).toHaveBeenCalledExactlyOnceWith(tx, actor.userId, targetId, {
      ...payload().command,
      intent: { ...payload().command.intent, targetId },
    });
    mutateWithinTransaction.mockClear();
    executeForTarget.mockImplementationOnce(async (_req, _required, _target, _proof, command) =>
      command(tx, actor, randomUUID()),
    );
    await expect(service.execute(request, payload())).rejects.toMatchObject({ status: 403 });
    expect(mutateWithinTransaction).not.toHaveBeenCalled();
  });

  it('does not execute a writer on denied admission and propagates a writer failure', async () => {
    executeForTarget.mockResolvedValueOnce(null);
    await expect(service.execute(request, payload())).resolves.toBeNull();
    expect(mutateWithinTransaction).not.toHaveBeenCalled();
    const failure = new Error('audit failed');
    mutateWithinTransaction.mockRejectedValueOnce(failure);
    await expect(service.execute(request, payload())).rejects.toBe(failure);
  });
});
