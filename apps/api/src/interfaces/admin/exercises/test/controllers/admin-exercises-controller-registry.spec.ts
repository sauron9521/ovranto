import { GUARDS_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ADMIN_COOKIE_ROUTE } from '#common/auth/admin-cookie-route';
import { AdminSessionCookieProvider } from '#common/auth/admin-session-cookie.provider';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { AdminExercisesApiModule } from '../../admin-exercises-api.module.js';
import { AdminExercisesController } from '../../controllers/admin-exercises.controller.js';

describe('Admin exercise adapter registry', () => {
  it('registers only the dedicated Admin cookie controller', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AdminExercisesApiModule)).toEqual([
      AdminExercisesController,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, AdminExercisesController)).toBe('admin/exercises');
    expect(Reflect.getMetadata(ADMIN_COOKIE_ROUTE, AdminExercisesController)).toBe(true);
    expect(Reflect.getMetadata('authentication:route', AdminExercisesController)).toMatchObject({
      public: false,
      providers: [AdminSessionCookieProvider],
    });
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminExercisesController)).toEqual([
      AdminOriginGuard,
      AdminSessionPurposeGuard,
    ]);
  });
});
