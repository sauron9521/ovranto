import { Injectable } from '@nestjs/common';
import type { NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/**
 * Private and mixed-visibility API resources must not be cached across users.
 * Runs before authentication guards, validation and controller interceptors.
 */
const SENSITIVE_API_ROOTS = new Set([
  'users',
  'notifications',
  'workouts',
  'workout-analytics',
  'body-measurements',
  'trainer-athletes',
  'trainer-dashboard',
  'trainer-applications',
  'admin',
  'training-programs',
  'template-folders',
  'workout-templates',
  'template-shares',
  'exercises',
  'avatars',
]);

@Injectable()
export class PrivateApiNoStoreMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: NextFunction): void {
    const [, first, second] = request.path.toLowerCase().split('/', 3);
    const root = first === 'v1' ? second : first;
    if (root && SENSITIVE_API_ROOTS.has(root)) {
      response.setHeader('Cache-Control', 'no-store');
    }

    next();
  }
}
