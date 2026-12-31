import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import { PrivateApiNoStoreMiddleware } from './private-api-no-store.middleware.js';

describe('PrivateApiNoStoreMiddleware', () => {
  const middleware = new PrivateApiNoStoreMiddleware();

  function invoke(path: string) {
    const setHeader = vi.fn();
    const next = vi.fn() as NextFunction;
    middleware.use({ path } as Request, { setHeader } as unknown as Response, next);
    expect(next).toHaveBeenCalledOnce();
    return setHeader;
  }

  it.each([
    '/users',
    '/notifications',
    '/notifications/unread-count',
    '/notifications/abc/read',
    '/users/me',
    '/workouts',
    '/workouts/123',
    '/v1/workouts',
    '/v1/workouts/123/export',
    '/v1/body-measurements/statistics',
    '/v1/exercises/muscle-groups',
    '/V1/USERS/me',
    '/trainer-athletes',
    '/trainer-dashboard/overview',
    '/trainer-dashboard/clients/123/progress',
    '/v1/trainer-dashboard/overview',
    '/V1/TRAINER-DASHBOARD/clients/123/progress',
    '/workout-analytics/summary',
    '/workout-analytics/personal-records',
    '/v1/workout-analytics/exercises/123',
    '/v1/workout-analytics/exercises/123/previous-sets',
    '/trainer-applications',
    '/trainer-applications/me',
    '/admin/trainer-applications',
    '/admin/trainer-applications/123/approve',
    '/training-programs/abc',
    '/template-folders',
    '/workout-templates',
    '/template-shares',
    '/v1/template-shares/abc',
    '/v1/workout-templates/abc',
    '/v1/template-folders/reorder',
    '/v1/training-programs/abc',
    '/v1/training-programs/assignments',
    '/body-measurements/statistics',
    '/exercises', // Mixed guest/private library requires non-shared caching.
    '/avatars/1234.png',
    '/USERS/me',
  ])('marks sensitive path %s as no-store', (path) => {
    expect(invoke(path)).toHaveBeenCalledExactlyOnceWith('Cache-Control', 'no-store');
  });

  it.each([
    '/health/live',
    '/auth/login', // Already covered by AuthNoStoreMiddleware.
    '/about',
    '/users-other',
    '/exercises-public',
    '/workoutsOther',
    '/trainer-dashboard-public',
    '/v1/workout-analytics-public',
    '/v1/workouts-other',
    '/v1/health/live',
    '/v2/workouts',
    '/v1',
    '/',
  ])('does not alter unrelated path %s', (path) => {
    expect(invoke(path)).not.toHaveBeenCalled();
  });
});
