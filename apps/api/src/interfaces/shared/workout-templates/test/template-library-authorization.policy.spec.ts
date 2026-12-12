import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import type { HttpAuthorizationPrincipal } from '#common/authorization/http-authorization-principal';
import { TemplateFoldersController } from '../controllers/template-folders.controller.js';
import { WorkoutTemplatesController } from '../controllers/workout-templates.controller.js';
import { TemplateSharesController } from '../controllers/template-shares.controller.js';
import { TemplateLibraryAuthorizationPolicy } from '../policies/template-library-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const expectedRevision = 'a'.repeat(64);
const query = { page: 1, limit: 20, status: 'active' as const };

function fixture(authorization: AuthorizationService) {
  const folder = {
    list: vi.fn(),
    create: vi.fn(),
    reorder: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
  };
  const template = Object.fromEntries(
    ['list', 'create', 'reorder', 'findOne', 'update', 'move', 'clone', 'archive'].map((name) => [
      name,
      vi.fn(),
    ]),
  ) as Record<
    'list' | 'create' | 'reorder' | 'findOne' | 'update' | 'move' | 'clone' | 'archive',
    ReturnType<typeof vi.fn>
  >;
  const share = { list: vi.fn(), revoke: vi.fn() };
  const folders = new TemplateFoldersController(folder as never, authorization);
  const templates = new WorkoutTemplatesController(template as never, authorization);
  const shares = new TemplateSharesController(share as never, authorization);
  const content = { title: 'Strength', exercises: [] };
  const calls = (principal: HttpAuthorizationPrincipal | null) => [
    () => folders.list(principal, query),
    () => folders.create(principal, { name: 'Strength' }),
    () => folders.reorder(principal, { expectedIds: [id], folderIds: [id] }),
    () => folders.findOne(principal, id),
    () => folders.update(principal, id, { name: 'Strength' }),
    () => folders.archive(principal, id),
    () => templates.list(principal, query),
    () => templates.create(principal, { ...content, folderId: null }),
    () => templates.reorder(principal, { folderId: null, expectedIds: [id], templateIds: [id] }),
    () => templates.findOne(principal, id),
    () => templates.update(principal, id, { ...content, expectedRevision }),
    () => templates.move(principal, id, { folderId: null, expectedRevision }),
    () => templates.clone(principal, id, { title: 'Copy', folderId: null, expectedRevision }),
    () => templates.archive(principal, id, { expectedRevision }),
    () => shares.list(principal, { direction: 'received', page: 1, limit: 20 }),
    () => shares.revoke(principal, id),
  ];
  const methods = [...Object.values(folder), ...Object.values(template), ...Object.values(share)];
  return { calls, methods };
}

describe('Template library policy admission', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ApiAuthorizationModule],
      providers: [TemplateLibraryAuthorizationPolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
  });
  afterAll(async () => module?.close());

  it.each(['ATHLETE', 'TRAINER'] as const)(
    'admits ordinary %s and delegates only the authenticated ID',
    async (role) => {
      const principal = { realm: 'ordinary', id, role } as const;
      const { calls, methods } = fixture(authorization);
      for (const [index, call] of calls(principal).entries()) {
        await call();
        expect(methods[index]!.mock.calls).toHaveLength(1);
        expect(methods[index]!.mock.calls[0]![0]).toBe(id);
      }
    },
  );

  it('rejects missing and nonordinary principals before service execution', async () => {
    const { calls, methods } = fixture(authorization);
    for (const principal of [
      null,
      { realm: 'admin', id, role: 'ADMIN', assurance: 'totp' } as const,
    ]) {
      expect(
        await authorization.can(TemplateLibraryAuthorizationPolicy, 'useLibrary', principal),
      ).toBe(false);
      await expect(
        authorization.authorize(TemplateLibraryAuthorizationPolicy, 'requireUseLibrary', principal),
      ).rejects.toThrow('Workout template library is not available');
      await expect(
        authorization.authorize(
          TemplateLibraryAuthorizationPolicy,
          'requireManageShares',
          principal,
        ),
      ).rejects.toThrow('Template sharing is not available');
      for (const [index, call] of calls(principal).entries()) {
        await expect(call()).rejects.toThrow(
          index < 14
            ? 'Workout template library is not available'
            : 'Template sharing is not available',
        );
      }
    }
    for (const method of methods) expect(method).not.toHaveBeenCalled();
  });

  it('does not delegate if authorization rejects', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { calls, methods } = fixture({ authorize } as never);
    const principal = { realm: 'ordinary', id, role: 'TRAINER' } as const;
    for (const call of calls(principal)) await expect(call()).rejects.toThrow('denied');
    expect(authorize).toHaveBeenCalledTimes(16);
    for (const method of methods) expect(method).not.toHaveBeenCalled();
    for (const [index, args] of authorize.mock.calls.entries()) {
      expect(args).toEqual([
        TemplateLibraryAuthorizationPolicy,
        index < 14 ? 'requireUseLibrary' : 'requireManageShares',
        principal,
      ]);
    }
  });
});
