import { AuthorizationModule } from '@nestjs/authorization';
import type { INestApplication, NestInterceptor, Type } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { APP_INTERCEPTOR, ApplicationConfig } from '@nestjs/core';
import type request from 'supertest';
import { expect, vi } from 'vitest';

// The interceptor is private to the package. Resolve its public Nest provider
// registration instead of importing internals or matching a minifiable name.
function authorizationInterceptor(app: INestApplication) {
  const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AuthorizationModule) as {
    provide?: unknown;
    useExisting?: Type<NestInterceptor>;
  }[];
  const registrations = providers.filter((provider) => provider.provide === APP_INTERCEPTOR);
  expect(registrations).toHaveLength(1);
  const token = registrations[0].useExisting;
  if (!token) throw new Error('Review the authorization interceptor registration');
  const matches = app
    .get(ApplicationConfig)
    .getGlobalInterceptors()
    .filter((interceptor) => interceptor instanceof token);
  expect(matches).toHaveLength(1);
  return matches[0];
}

function comparable(response: request.Response) {
  const { headers, status } = response;
  const body = response.body as Record<string, unknown>;
  const cache = headers['cache-control'];
  const contentType = headers['content-type'];
  if (status < 400) return { status, cache, contentType, body };

  expect(cache).toBe('no-store');
  expect(body.statusCode).toBe(status);
  expect(body.requestId).toEqual(expect.any(String));
  expect(body.requestId).toBe(headers['x-request-id']);
  expect(body.timestamp).toEqual(expect.any(String));
  expect(new Date(String(body.timestamp)).toISOString()).toBe(body.timestamp);
  // Compare every other field, including the application code and message.
  return { status, cache, contentType, body: { ...body, requestId: null, timestamp: null } };
}

// Only replay deterministic reads and requests that cannot commit changes.
// The app instance, authentication, guards, pipes and exception filter stay
// identical. Replace just the vendor error mapping for one control request.
export function compareAuthorizationResponses(app: INestApplication) {
  const interceptor = authorizationInterceptor(app);
  return async (
    send: () => request.Test,
    status: number,
    phase: 'guard' | 'handler',
    check?: (response: request.Response) => void,
  ) => {
    const spy = vi.spyOn(interceptor, 'intercept');
    try {
      async function run() {
        spy.mockClear();
        const response = await send().expect(status);
        expect(spy).toHaveBeenCalledTimes(phase === 'guard' ? 0 : 1);
        check?.(response);
        return comparable(response);
      }
      const actual = await run();
      spy.mockImplementationOnce((_context, next) => next.handle());
      expect(await run()).toEqual(actual);
    } finally {
      spy.mockRestore();
    }
  };
}
