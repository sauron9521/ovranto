import 'reflect-metadata';
import { AuthorizationService } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiAuthorizationModule } from '#common/authorization/api-authorization.module';
import { TemplateSharesController } from '../controllers/template-shares.controller.js';
import { TemplateLibraryAuthorizationPolicy } from '../policies/template-library-authorization.policy.js';

const id = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
const resourceId = '11111111-1111-4111-8111-111111111111';
const input = {
  templateId: resourceId,
  relationshipId: resourceId,
  expectedRevision: 'a'.repeat(64),
};

function fixture(authorization: AuthorizationService) {
  const service = { grant: vi.fn(), content: vi.fn() };
  const controller = new TemplateSharesController(service as never, authorization);
  return { controller, service };
}

describe('Template share owner authorization', () => {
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

  it('delegates authenticated identity without inferring relationship or recipient rights', async () => {
    const { controller, service } = fixture(authorization);
    expect(
      await authorization.can(TemplateLibraryAuthorizationPolicy, 'accessAsOwner', { id }),
    ).toBe(true);
    await controller.grant(id, input);
    await controller.content(id, resourceId);
    expect(service.grant).toHaveBeenCalledExactlyOnceWith(id, input);
    expect(service.content).toHaveBeenCalledExactlyOnceWith(id, resourceId);
  });

  it('rejects malformed owner and preserves concealed content errors', async () => {
    const { controller, service } = fixture(authorization);
    for (const owner of [null, { id: 'invalid' }]) {
      expect(
        await authorization.can(TemplateLibraryAuthorizationPolicy, 'accessAsOwner', owner),
      ).toBe(false);
      await expect(
        authorization.authorize(
          TemplateLibraryAuthorizationPolicy,
          'requireShareGrantOwner',
          owner,
        ),
      ).rejects.toThrow('Template sharing is not available');
      await expect(
        authorization.authorize(
          TemplateLibraryAuthorizationPolicy,
          'requireShareContentOwner',
          owner,
        ),
      ).rejects.toThrow('Shared template not found');
    }
    await expect(controller.grant('invalid', input)).rejects.toThrow(
      'Template sharing is not available',
    );
    await expect(controller.content('invalid', resourceId)).rejects.toThrow(
      'Shared template not found',
    );
    expect(service.grant).not.toHaveBeenCalled();
    expect(service.content).not.toHaveBeenCalled();
  });

  it('preserves resource-specific service errors unchanged', async () => {
    const { controller, service } = fixture(authorization);
    const error = new Error('Active relationship not found');
    service.grant.mockRejectedValue(error);
    await expect(controller.grant(id, input)).rejects.toBe(error);
    const unavailable = new Error('Shared template not found');
    service.content.mockRejectedValue(unavailable);
    await expect(controller.content(id, resourceId)).rejects.toBe(unavailable);
  });

  it('never delegates when admission rejects', async () => {
    const authorize = vi.fn().mockRejectedValue(new Error('denied'));
    const { controller, service } = fixture({ authorize } as never);
    await expect(controller.grant(id, input)).rejects.toThrow('denied');
    await expect(controller.content(id, resourceId)).rejects.toThrow('denied');
    expect(authorize.mock.calls).toEqual([
      [TemplateLibraryAuthorizationPolicy, 'requireShareGrantOwner', { id }],
      [TemplateLibraryAuthorizationPolicy, 'requireShareContentOwner', { id }],
    ]);
    for (const args of authorize.mock.calls) expect(Object.isFrozen(args[2])).toBe(true);
    expect(service.grant).not.toHaveBeenCalled();
    expect(service.content).not.toHaveBeenCalled();
  });
});
