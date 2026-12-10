import { MODULE_METADATA } from '@nestjs/common/constants';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  AdminWorkoutMetricsService,
  assertWorkoutAthlete,
  WorkoutsService,
  type WorkoutActor,
} from '../public-api.js';
import type { WorkoutActor as InternalWorkoutActor } from '../types/workout.types.js';
import { assertWorkoutAthlete as internalAssertWorkoutAthlete } from '../policies/workout-access.policy.js';

import { AdminWorkoutMetricsService as InternalAdminWorkoutMetricsService } from '../services/admin-workout-metrics.service.js';
import { WorkoutsService as InternalWorkoutsService } from '../services/workouts.service.js';
import { WorkoutsModule } from '../workouts.module.js';

describe('Workouts public contract', () => {
  it('re-exports the exact canonical policy without duplicated authorization logic', () => {
    expect(assertWorkoutAthlete).toBe(internalAssertWorkoutAthlete);
  });

  it('exposes the exact existing actor type', () => {
    expectTypeOf<WorkoutActor>().toEqualTypeOf<InternalWorkoutActor>();
    expectTypeOf<WorkoutActor['id']>().toEqualTypeOf<string>();
  });

  it('re-exports only the approved workout service and privileged metrics provider', () => {
    expect(WorkoutsService).toBe(InternalWorkoutsService);
    expect(AdminWorkoutMetricsService).toBe(InternalAdminWorkoutMetricsService);
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, WorkoutsModule)).toEqual([
      WorkoutsService,
      AdminWorkoutMetricsService,
    ]);
  });

  it('accepts only persisted athlete capability and denies admins', () => {
    expect(() => assertWorkoutAthlete({ athlete: true, admin: false })).not.toThrow();
    expect(() => assertWorkoutAthlete({ athlete: false, admin: false })).toThrow(
      ForbiddenException,
    );
    expect(() => assertWorkoutAthlete({ athlete: true, admin: true })).toThrow(ForbiddenException);
    expect(() => assertWorkoutAthlete({ athlete: false, admin: true })).toThrow(
      'Only athletes can manage personal workouts',
    );
  });
});
