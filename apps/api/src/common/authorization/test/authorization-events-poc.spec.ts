import 'reflect-metadata';

import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

import {
  AuthorizationEvents,
  AuthorizationModule,
  AuthorizationService,
  Policy,
  type AuthorizationEvent,
} from '@nestjs/authorization';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { AdminAuditLogger } from '../../audit/admin-audit.logger.js';

const actorId = 'f09d7567-626e-45d8-99f1-829ce4204fbd';
type Actor = { id: string; email?: string };

@Policy()
class AuditFixturePolicy {
  readConsole(actor: Actor | null, _subject?: unknown) {
    return actor?.id === actorId;
  }

  assignRole(_actor: Actor | null, _subject: unknown) {
    return false;
  }
}

// Test-only mapping, called solely at a trusted Admin boundary. No raw
// event forwarding, guessed permission names, or untrusted target IDs.
function mapTrustedAdminDenial(event: AuthorizationEvent) {
  if (
    event.type !== 'denied' ||
    event.reason !== 'forbidden' ||
    event.policy !== AuditFixturePolicy.name ||
    event.ability !== 'assignRole'
  )
    return null;
  const principal = z.object({ id: z.uuid() }).safeParse(event.user);
  if (!principal.success) return null;
  return {
    actorId: principal.data.id,
    permission: 'admin.roles.assign' as const,
    outcome: 'denied' as const,
  };
}

describe('AUTHZ02 authorization denial telemetry and microbenchmark', () => {
  let module: TestingModule;
  let authorization: AuthorizationService;
  let events: AuthorizationEvents;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [AuthorizationModule.forRoot({ globalGuard: false })],
      providers: [AuditFixturePolicy],
    }).compile();
    await module.init();
    authorization = module.get(AuthorizationService);
    events = module.get(AuthorizationEvents);
  });

  afterAll(async () => {
    await module?.close();
  });

  it('can is silent; authorize emits a denial on both channels with raw inputs', async () => {
    const observable: AuthorizationEvent[] = [];
    const diagnostic: unknown[] = [];
    const subscriber = (event: unknown) => diagnostic.push(event);
    const subscription = events.events$.subscribe((event) => observable.push(event));
    const topic = channel('nestjs:authorization:denied');
    topic.subscribe(subscriber);
    const user = { id: actorId, email: 'synthetic-private@example.invalid' };
    const subject = { token: 'synthetic-sensitive-input' };
    try {
      expect(await authorization.can(AuditFixturePolicy, 'assignRole', user, subject)).toBe(false);
      await authorization.authorize(AuditFixturePolicy, 'readConsole', user);
      expect(observable).toHaveLength(0);
      expect(diagnostic).toHaveLength(0);
      await expect(
        authorization.authorize(AuditFixturePolicy, 'assignRole', user, subject),
      ).rejects.toThrow();
      expect(observable).toHaveLength(1);
      expect(diagnostic).toHaveLength(1);
      expect(observable[0]).toMatchObject({ user, args: [subject], reason: 'forbidden' });
      expect(diagnostic[0]).toEqual(observable[0]);
    } finally {
      subscription.unsubscribe();
      topic.unsubscribe(subscriber);
    }
  });

  it('maps only an explicit trusted Admin denial to the real pseudonymized logger', async () => {
    const spy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const audit = new AdminAuditLogger();
    const subscription = events.events$.subscribe((event) => {
      const input = mapTrustedAdminDenial(event);
      if (input) audit.record(input);
    });
    try {
      await expect(
        authorization.authorize(
          AuditFixturePolicy,
          'assignRole',
          { id: actorId, email: 'private@example.invalid' },
          { token: 'synthetic-secret' },
        ),
      ).rejects.toThrow();
      await expect(
        authorization.authorize(AuditFixturePolicy, 'assignRole', null, {}),
      ).rejects.toThrow();
      await expect(
        authorization.authorize(AuditFixturePolicy, 'assignRole', { id: 'not-uuid' }, {}),
      ).rejects.toThrow();
      await expect(
        authorization.authorize(AuditFixturePolicy, 'readConsole', { id: 'other' }),
      ).rejects.toThrow();
      expect(spy).toHaveBeenCalledTimes(1);
      const record = spy.mock.calls[0]?.[0];
      expect(record).toMatchObject({
        event: 'ADMIN_AUDIT_EVENT',
        permission: 'admin.roles.assign',
        outcome: 'denied',
        actorHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      expect(JSON.stringify(record)).not.toContain(actorId);
      expect(JSON.stringify(record)).not.toContain('private@example.invalid');
      expect(JSON.stringify(record)).not.toContain('synthetic-secret');
    } finally {
      subscription.unsubscribe();
      spy.mockRestore();
    }
  });

  it('measures warm in-process dispatch without imposing a noisy CI latency threshold', async () => {
    const user = { id: actorId };
    const direct = module.get(AuditFixturePolicy);
    const samples = 20;
    const iterations = 500;
    const baseline: number[] = [];
    const candidate: number[] = [];
    async function measure(useLibrary: boolean) {
      const start = performance.now();
      let allowed = 0;
      for (let index = 0; index < iterations; index++) {
        const result = useLibrary
          ? await authorization.can(AuditFixturePolicy, 'readConsole', user)
          : await Promise.resolve(direct.readConsole(user));
        if (result) allowed++;
      }
      expect(allowed).toBe(iterations);
      return ((performance.now() - start) * 1000) / iterations;
    }
    await measure(false);
    await measure(true);
    for (let index = 0; index < samples; index++) {
      if (index % 2 === 0) {
        baseline.push(await measure(false));
        candidate.push(await measure(true));
      } else {
        candidate.push(await measure(true));
        baseline.push(await measure(false));
      }
    }
    const median = (values: number[]) =>
      [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
    const result = { baselineUs: median(baseline), candidateUs: median(candidate) };
    expect(Number.isFinite(result.candidateUs)).toBe(true);
    console.info('AUTHZ02_MICROBENCH', JSON.stringify(result));
  });
});
